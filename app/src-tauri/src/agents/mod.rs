//! Swartz agent configuration and Rig Harness integration.

mod acp;
pub(crate) mod profiles;

pub(crate) use acp::HarnessService;

#[expect(
    dead_code,
    reason = "Tool adapters are compiled for review, not registered with Harness yet"
)]
pub(crate) mod tools;

use rig_harness::{
    prelude::*,
    rig_core::{
        catalog::{Catalog, Connector, ModelSpec, ReasoningSupport},
        completion::Effort,
        operation::Completion,
        providers::registry::ProviderId,
        serve::{ErasedHandler, adapters::ModelAdapter},
    },
};

use crate::{clients::model::ModelConnection, storage::credentials::read_config};

/// Start the internal ACP front. Rig launches this executable for each session.
pub(crate) fn run_harness() -> Result<(), String> {
    // Only Swartz's configured model is reachable; no ambient provider keys or
    // Rig coding defaults, file tools, shell, subagents or project instructions.
    let mut invoked = Invoked::from_env();
    let mut connector = Connector::new(Catalog::default());
    if let Some(config) = read_config()? {
        let connection = ModelConnection::new(config)?;
        invoked.args.model = Some(format!("swartz/{}", connection.config.model));
        let vendor =
            ProviderId::declare("swartz").map_err(|_| "Could not register Swartz model.")?;
        let mut names = vec![connection.config.model.clone()];
        let deepseek = reqwest::Url::parse(&connection.config.base_url)
            .ok()
            .is_some_and(|url| url.host_str() == Some("api.deepseek.com"));
        if deepseek {
            for name in ["deepseek-flash", "deepseek-v4-pro"] {
                if !names.iter().any(|known| known == name) {
                    names.push(name.to_owned());
                }
            }
        }
        let mut models = std::collections::HashMap::new();
        for name in names {
            models.insert(name.clone(), connection.completion_model(Some(&name))?);
            connector.catalog_mut().insert(
                ModelSpec::new(vendor, name)
                    .with_tools(true)
                    .with_reasoning(if deepseek {
                        ReasoningSupport::Listed {
                            levels: vec![Effort::Low, Effort::High, Effort::Max],
                            budget: None,
                            can_disable: true,
                            default: None,
                        }
                    } else {
                        ReasoningSupport::Unknown { default: None }
                    }),
            );
        }
        connector.provide(
            vendor,
            move |spec: &ModelSpec, _: &Catalog, _: &rig_harness::rig_core::catalog::Transport| {
                let model = models.get(&spec.id).ok_or(
                    rig_harness::rig_core::providers::registry::ConnectError::MissingKey {
                        vendor: "swartz".into(),
                        tried: vec![],
                    },
                )?;
                Ok(ErasedHandler::new(ModelAdapter::<Completion>::new(
                    spec.reference(),
                    model.clone(),
                )))
            },
        );
    }
    let mut app = App::new();
    app.insert_resource(invoked)
        .add_plugins((HeadlessPlugins, RigHarnessPlugins))
        .insert_resource(Models(connector))
        .add_plugins((
            rig_acp::AcpPlugin,
            rig_basics::sessions::SessionsPlugin,
            rig_basics::models::ModelsPlugin,
        ))
        .add_systems(
            AgentPass,
            model_request_options.in_set(PrepareSystems::Compose),
        );
    profiles::tutor::register(&mut app);
    match rig_harness::run(app) {
        AppExit::Success => Ok(()),
        AppExit::Error(_) => Err("The Tutor Harness stopped unexpectedly.".into()),
    }
}

type AdmittedModelCall = (Added<Admitted>, Or<(With<TurnCall>, With<SideCall>)>);

fn model_request_options(mut calls: Query<&mut ModelRequest, AdmittedModelCall>) {
    for mut call in &mut calls {
        call.request_mut().additional_params = Some(serde_json::json!({"store": false}));
    }
}
