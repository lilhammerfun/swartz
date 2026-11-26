//! Owns the ACP router and its pipes. Rig alone owns durable conversation records.

use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::sync::{Mutex as AsyncMutex, oneshot};

struct Pending(oneshot::Sender<Result<Value, String>>);
type EventSink = Arc<dyn Fn(Value) + Send + Sync>;

struct Bridge {
    child: Child,
    input: Option<ChildStdin>,
    pending: Arc<Mutex<HashMap<u64, Pending>>>,
    events: Arc<Mutex<Option<EventSink>>>,
    next: AtomicU64,
}

impl Bridge {
    fn start(home: &PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(home.join("workspace"))
            .map_err(|_| "Could not create the Tutor data directory.")?;
        let mut child =
            Command::new(std::env::current_exe().map_err(|_| "Could not locate Swartz.")?)
                .arg("acp")
                .env("RIG_HOME", home)
                .current_dir(home.join("workspace"))
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| "Could not start the Tutor Harness.")?;
        let input = child.stdin.take().ok_or("Tutor stdin is unavailable.")?;
        let output = child.stdout.take().ok_or("Tutor stdout is unavailable.")?;
        let pending = Arc::new(Mutex::new(HashMap::<u64, Pending>::new()));
        let events = Arc::new(Mutex::new(None::<EventSink>));
        let (waiting, updates) = (pending.clone(), events.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                let Ok(line) = line else { break };
                let Ok(value) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if let Some(id) = value["id"].as_u64() {
                    if let Some(Pending(sender)) =
                        waiting.lock().ok().and_then(|mut p| p.remove(&id))
                    {
                        let result = if value.get("error").is_some() {
                            // Provider error bodies may contain credentials or source text.
                            Err("The Tutor request failed. Check Model settings and retry.".into())
                        } else {
                            Ok(value["result"].clone())
                        };
                        let _ = sender.send(result);
                    }
                } else if value["method"] == "session/update"
                    && let Ok(events) = updates.lock()
                    && let Some(events) = &*events
                {
                    events(value["params"].clone());
                }
            }
            if let Ok(mut waiting) = waiting.lock() {
                for (_, Pending(sender)) in waiting.drain() {
                    let _ = sender.send(Err(
                        "The Tutor Harness connection closed. Reopen the conversation to continue."
                            .into(),
                    ));
                }
            }
        });
        Ok(Self {
            child,
            input: Some(input),
            pending,
            events,
            next: AtomicU64::new(1),
        })
    }

    fn send(&mut self, value: &Value) -> Result<(), String> {
        let input = self
            .input
            .as_mut()
            .ok_or("The Tutor Harness connection closed.")?;
        serde_json::to_writer(&mut *input, value)
            .map_err(|_| "Could not write to the Tutor Harness.")?;
        input
            .write_all(b"\n")
            .and_then(|_| input.flush())
            .map_err(|_| "The Tutor Harness connection closed.".into())
    }

    fn request(
        &mut self,
        method: &str,
        params: Value,
    ) -> Result<oneshot::Receiver<Result<Value, String>>, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = oneshot::channel();
        self.pending
            .lock()
            .map_err(|_| "Could not access Tutor requests.")?
            .insert(id, Pending(send));
        if let Err(error) =
            self.send(&json!({"jsonrpc":"2.0", "id":id, "method":method, "params":params}))
        {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        Ok(receive)
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        // EOF asks ACP to cancel, flush and reap every session before exiting.
        drop(self.input.take());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(12);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                _ if std::time::Instant::now() >= deadline => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    break;
                }
                _ => std::thread::sleep(std::time::Duration::from_millis(20)),
            }
        }
    }
}

pub(crate) struct HarnessService {
    home: PathBuf,
    bridge: Mutex<Option<Bridge>>,
    operation: AsyncMutex<()>,
    opened: Mutex<HashSet<String>>,
}

impl HarnessService {
    pub(crate) fn new(home: PathBuf) -> Self {
        Self {
            home,
            bridge: Mutex::new(None),
            operation: AsyncMutex::new(()),
            opened: Mutex::new(HashSet::new()),
        }
    }

    async fn rpc(&self, method: &str, params: Value) -> Result<Value, String> {
        let receive = self
            .bridge
            .lock()
            .map_err(|_| "Could not access the Tutor Harness.")?
            .as_mut()
            .ok_or("The Tutor Harness is not running.")?
            .request(method, params)?;
        tokio::time::timeout(std::time::Duration::from_secs(180), receive)
            .await
            .map_err(|_| "The Tutor Harness timed out. Restart Swartz before retrying.")?
            .map_err(|_| "The Tutor Harness connection closed.")?
    }

    pub(crate) async fn request(
        &self,
        method: String,
        mut params: Value,
        events: impl Fn(Value) + Send + Sync + 'static,
    ) -> Result<Value, String> {
        if !matches!(
            method.as_str(),
            "session/new"
                | "session/list"
                | "session/load"
                | "session/prompt"
                | "session/set_config_option"
        ) {
            return Err("Unsupported Tutor operation.".into());
        }
        if !params.is_object()
            || serde_json::to_vec(&params)
                .map_err(|_| "Invalid Tutor input.")?
                .len()
                > 256_000
        {
            return Err("The Tutor input must be an object under 256 KB.".into());
        }
        let _operation = self.operation.lock().await;
        let start = {
            let mut bridge = self
                .bridge
                .lock()
                .map_err(|_| "Could not access the Tutor Harness.")?;
            if bridge
                .as_mut()
                .is_some_and(|bridge| matches!(bridge.child.try_wait(), Ok(Some(_))))
            {
                drop(bridge.take());
                self.opened
                    .lock()
                    .map_err(|_| "Tutor sessions unavailable.")?
                    .clear();
            }
            if bridge.is_none() {
                *bridge = Some(Bridge::start(&self.home)?);
                true
            } else {
                false
            }
        };
        if start {
            self.rpc("initialize", json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"Swartz","version":"0.1.0"}})).await?;
        }
        {
            let bridge = self
                .bridge
                .lock()
                .map_err(|_| "Could not access the Tutor Harness.")?;
            *bridge
                .as_ref()
                .ok_or("Tutor unavailable.")?
                .events
                .lock()
                .map_err(|_| "Tutor events unavailable.")? = Some(Arc::new(events));
        }
        // ACP cwd is an internal stable workspace, independent of learning projects.
        if matches!(
            method.as_str(),
            "session/new" | "session/load" | "session/list"
        ) {
            params["cwd"] = json!(self.home.join("workspace"));
        }
        if matches!(method.as_str(), "session/new" | "session/load") {
            params["mcpServers"] = json!([]);
        }
        if method == "session/load" {
            let id = params["sessionId"]
                .as_str()
                .ok_or("A Rig session ID is required.")?;
            let opened = self
                .opened
                .lock()
                .map_err(|_| "Tutor sessions unavailable.")?
                .remove(id);
            if opened {
                self.rpc("session/close", json!({"sessionId":id})).await?;
            }
        }
        let result = self.rpc(&method, params.clone()).await;
        if result.is_ok() && matches!(method.as_str(), "session/new" | "session/load") {
            let id = if method == "session/new" {
                result.as_ref().ok().and_then(|v| v["sessionId"].as_str())
            } else {
                params["sessionId"].as_str()
            };
            if let Some(id) = id {
                self.opened
                    .lock()
                    .map_err(|_| "Tutor sessions unavailable.")?
                    .insert(id.to_owned());
            }
        }
        if let Ok(bridge) = self.bridge.lock()
            && let Some(bridge) = bridge.as_ref()
            && let Ok(mut events) = bridge.events.lock()
        {
            *events = None;
        }
        result
    }

    pub(crate) fn shutdown(&self) {
        if let Ok(mut bridge) = self.bridge.lock() {
            drop(bridge.take());
        }
        if let Ok(mut opened) = self.opened.lock() {
            opened.clear();
        }
    }

    pub(crate) fn cancel(&self, session_id: String) -> Result<(), String> {
        if let Some(bridge) = self
            .bridge
            .lock()
            .map_err(|_| "Tutor unavailable.")?
            .as_mut()
        {
            bridge.send(&json!({"jsonrpc":"2.0", "method":"session/cancel", "params":{"sessionId":session_id}}))?;
        }
        Ok(())
    }
}
