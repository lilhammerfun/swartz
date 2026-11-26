use crate::{
    agents::HarnessService,
    commands::{access::learner_action, error::CommandError},
    models::{
        operations::WriteReceipt,
        textbooks::synthesis::{SynthesisId, SynthesisSnapshot},
    },
    services::{
        access::ReadAccess,
        textbooks::synthesis::{
            self, CancelSynthesisResult, CancelTextbookSynthesis, RequestTextbookSynthesis,
        },
    },
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn request_textbook_synthesis(
    store: tauri::State<'_, BusinessStore>,
    input: RequestTextbookSynthesis,
) -> Result<WriteReceipt<SynthesisSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    synthesis::request_textbook_synthesis(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn read_textbook_synthesis(
    store: tauri::State<'_, BusinessStore>,
    synthesis_id: SynthesisId,
) -> Result<SynthesisSnapshot, CommandError> {
    synthesis::read_textbook_synthesis(store.inner(), &ReadAccess::Learner, synthesis_id)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub(crate) async fn cancel_textbook_synthesis(
    store: tauri::State<'_, BusinessStore>,
    harness: tauri::State<'_, HarnessService>,
    input: CancelTextbookSynthesis,
) -> Result<WriteReceipt<CancelSynthesisResult>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    synthesis::cancel_textbook_synthesis(store.inner(), harness.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
