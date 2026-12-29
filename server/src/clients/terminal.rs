//! Run one Bash script in a disposable, offline Docker container. The host never interprets model text.
use rig::tool::{Tool, ToolContext, ToolExecutionError};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};
use uuid::Uuid;

const OUTPUT_BYTES: u64 = 16 * 1024;

/// A terminal backed by the configured sandbox. The model cannot select an image or Docker arguments.
pub(crate) struct Bash {
    /// Local, administrator-provided image containing Bash, env and GNU timeout.
    image: String,
}

/// The whole script travels over stdin, never through a host shell or a Docker option.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Script {
    /// Self-contained Bash program without access to a previous call's filesystem.
    command: String,
}

/// Docker removes completed containers. A dropped Rig stream also needs to stop an active one.
struct RunningContainer {
    /// Unique server-generated name, cleared when the Docker client has reaped the container.
    name: Option<String>,
}

impl Drop for RunningContainer {
    /// Best-effort immediate cleanup on cancellation. The in-container deadline survives a lost client.
    fn drop(&mut self) {
        if let Some(name) = self.name.take() {
            let _ = Command::new("docker")
                .args(["rm", "--force", &name])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
        }
    }
}

impl Bash {
    /// Bind the configured image when offering the tool for one question.
    pub(crate) fn new(image: String) -> Self {
        Self { image }
    }

    /// Limit the writable filesystem, processes, memory, CPU, execution time and returned bytes.
    /// The host deadline also covers the Docker connection. No paths or sockets are mounted.
    async fn execute(&self, script: &str) -> std::io::Result<Value> {
        let name = format!("swartz-{}", Uuid::new_v4());
        let mut child = Command::new("docker")
            .args([
                "run",
                "--rm",
                "--interactive",
                "--pull=never",
                "--name",
                &name,
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--user=65534:65534",
                "--pids-limit=64",
                "--memory=128m",
                "--memory-swap=128m",
                "--cpus=0.5",
                "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777",
                "--workdir=/tmp",
                "--log-driver=none",
                "--no-healthcheck",
                "--entrypoint=/usr/bin/timeout",
                "--",
                &self.image,
                "--signal=KILL",
                "10",
                "/usr/bin/env",
                "-i",
                "PATH=/usr/local/bin:/usr/bin:/bin",
                "HOME=/tmp",
                "LANG=C.UTF-8",
                "/bin/bash",
                "--noprofile",
                "--norc",
                "-s",
            ])
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // Shell stderr is redirected inside the container. Docker diagnostics remain private.
            .stderr(Stdio::null())
            .spawn()?;
        let mut guard = RunningContainer { name: Some(name) };
        let mut stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        // Read concurrently with stdin so a script producing output before EOF cannot block the writer.
        let write = async move {
            stdin.write_all(b"exec 2>&1\nprintf '\\n'\n").await?;
            stdin.write_all(script.as_bytes()).await?;
            stdin.shutdown().await
        };
        let read = async {
            let mut bytes = Vec::new();
            stdout
                .take(OUTPUT_BYTES + 2)
                .read_to_end(&mut bytes)
                .await?;
            Ok::<_, std::io::Error>(bytes)
        };
        let (written, bytes) = tokio::join!(write, read);
        let mut bytes = bytes?;
        // The initial newline marks a started Bash process, including scripts that exit with 125–127.
        if bytes.first() != Some(&b'\n') {
            return Err(std::io::Error::other("Bash could not start"));
        }
        let truncated = bytes.len() as u64 > OUTPUT_BYTES + 1;
        let exit = if truncated {
            bytes.truncate(OUTPUT_BYTES as usize + 1);
            None
        } else {
            let status = child.wait().await?;
            guard.name = None;
            if status.success() {
                written?;
            }
            status.code()
        };
        let output = String::from_utf8_lossy(&bytes[1..]).replace('\0', "�");
        Ok(json!({"exitCode":exit, "output":output, "truncated":truncated}))
    }
}

impl Tool for Bash {
    const NAME: &'static str = "bash";
    type Args = Script;
    type Output = Value;
    type Error = ToolExecutionError;

    /// Describe the same environment and limits visible in the chat.
    fn description(&self) -> String {
        "Run a self-contained Bash script to check a calculation or demonstrate an example. Each call has a fresh offline /tmp, no host files, and no prior state. Stops after 10 seconds or 16 KiB of combined output. Inspect exitCode and truncated before using output.".into()
    }

    /// Expose only a single program, never runtime settings.
    fn parameters(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"required":["command"],
          "properties":{"command":{"type":"string","minLength":1,"maxLength":16384}}})
    }

    /// A failed container never falls back to the host. Return only public failures to the model.
    async fn call(&self, _: &mut ToolContext, args: Script) -> Result<Value, Self::Error> {
        if args.command.trim().is_empty()
            || args.command.len() > 16384
            || args.command.contains('\0')
        {
            return Err(ToolExecutionError::invalid_args(
                "Supply a Bash script of up to 16 KiB.",
            ));
        }
        timeout(Duration::from_secs(20), self.execute(&args.command))
            .await
            .map_err(|_| ToolExecutionError::other("Terminal timed out."))?
            .map_err(|_| ToolExecutionError::other("The isolated Bash terminal is unavailable."))
    }
}

#[cfg(test)]
mod tests {
    //! Exercise the configured container boundary without API credentials or external network calls.
    use super::*;

    /// The container's own deadline must stop a long script before the client deadline expires.
    #[tokio::test]
    #[ignore = "requires Docker and a local SWARTZ_TERMINAL_IMAGE with Bash and GNU timeout"]
    async fn bash_deadline() {
        let bash = Bash::new(std::env::var("SWARTZ_TERMINAL_IMAGE").unwrap());
        let result = timeout(
            Duration::from_secs(20),
            bash.execute("echo started; sleep 60; echo unexpected"),
        )
        .await
        .expect("Docker should terminate the script even when the client is still connected")
        .unwrap();
        assert_eq!(result["output"], "started\n");
        assert_ne!(result["exitCode"], 0);
    }

    /// Verify isolation, separate filesystems, nonzero exits and a bounded transcript on real Docker.
    #[tokio::test]
    #[ignore = "requires Docker and a local SWARTZ_TERMINAL_IMAGE with Bash and GNU timeout"]
    async fn isolated_bash() {
        let bash = Bash::new(std::env::var("SWARTZ_TERMINAL_IMAGE").unwrap());
        // A kernel may expose files such as bonding_masters next to the interface directories.
        let value = bash.execute(
            "set -e\ntest \"$(id -u)\" != 0\ntest \"$(echo /sys/class/net/*/)\" = /sys/class/net/lo/\ntest ! -e /var/run/docker.sock\ntest -z \"$DATABASE_URL\"\ntouch /tmp/first\necho $((6*7))\necho done >&2"
        ).await.unwrap();
        assert_eq!(
            value,
            json!({"output":"42\ndone\n","exitCode":0,"truncated":false})
        );
        let failed = bash
            .execute("test ! -e /tmp/first && exit 7")
            .await
            .unwrap();
        assert_eq!(failed["exitCode"], 7);
        let oversized = bash.execute("yes").await.unwrap();
        assert_eq!(oversized["truncated"], true);
        assert_eq!(
            oversized["output"].as_str().unwrap().len(),
            OUTPUT_BYTES as usize
        );
    }
}
