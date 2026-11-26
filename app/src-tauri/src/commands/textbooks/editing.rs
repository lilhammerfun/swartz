use crate::{
    commands::{access::learner_action, error::CommandError},
    models::{operations::WriteReceipt, textbooks::TextbookSnapshot},
    services::textbooks::editing::{self, EditTextbook},
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn edit_textbook(
    store: tauri::State<'_, BusinessStore>,
    input: EditTextbook,
) -> Result<WriteReceipt<TextbookSnapshot>, CommandError> {
    let authority = learner_action(&input.operation_id, &input)?;
    editing::edit_textbook(store.inner(), &authority, input)
        .await
        .map_err(Into::into)
}
