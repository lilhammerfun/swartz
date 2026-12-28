"use client";
/** A textbook's description is its learning goal. Only a regular chat can change it. */
import { useTranslation } from "react-i18next";
import { IconTarget } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import type { Project } from "@/lib/types";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";

/** Projects share their model selection and conversation lifecycle with the workspace. */
export type LearningActions = {
  /** Read the new-chat model's capabilities without exposing selection controls. */
  model: Pick<
    ModelPickerProps,
    "groups" | "connectionId" | "value" | "connectionsLoading"
  >;
  /** Prevent a second learning request while the first chat is being created. */
  creating: boolean;
  /** Submit an explicit learning request as a normal new chat. */
  onStart: (text: string, request?: "goal" | "plan") => void;
};
type Props = LearningActions & {
  /** Current workspace project. */
  project: Project;
};

/** Offer a regular chat only when a published textbook lacks a learning goal. */
export function MissingLearningGoal({
  project,
  model,
  creating,
  onStart,
}: Props) {
  const { t: tr } = useTranslation();
  const catalog = model.connectionId
    ? model.groups.find((g) => g.connection.id === model.connectionId)
    : model.groups[0];
  const tools = catalog?.models.find((m) => m.id === model.value)?.tools;
  const start = tools && !creating ? onStart : undefined;

  /** Request a reviewable suggestion from this project's conversations. */
  function create() {
    start?.(
      tr(
        "Based on our chats in “{{project}}”, suggest a learning goal for me to review.",
        { project: project.title },
      ),
    );
  }

  const hint = !tools && !model.connectionsLoading && !catalog?.loading && (
    <p className="text-muted-foreground">
      {tr(
        "In New chat, choose a model that supports tools to start a learning chat.",
      )}
    </p>
  );
  return (
    <Empty className="page-empty">
      <IconTarget size={32} aria-hidden="true" />
      <EmptyHeader>
        <EmptyTitle>{tr("No learning goal yet")}</EmptyTitle>
        <EmptyDescription>
          {tr(
            "Swartz can suggest a goal from your chats in this project. You can review it before saving.",
          )}
        </EmptyDescription>
      </EmptyHeader>
      <Button variant="default" disabled={!start} onClick={create}>
        {tr("Set learning goal")}
      </Button>
      {hint}
    </Empty>
  );
}
