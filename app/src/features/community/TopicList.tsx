/** Render a paginated series of public or group discussions in their original context. */
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { IconMessages, IconBook2 } from "@tabler/icons-react";
import { communityHref, topicHref, type TopicCard } from "./api";
import { BylineLink, Collection, Published } from "./Shared";

/** Show the question, author, origin and whether the discussion has been distilled. */
export function TopicList({
  params,
  empty,
}: {
  params: Record<string, string>;
  empty: string;
}) {
  const { t: tr } = useTranslation();
  const explained = params.explained === "true";
  return (
    <Collection<TopicCard>
      path={"/topics?" + new URLSearchParams(params)}
      empty={empty}
    >
      {(topic) => (
        <article className="community-topic-row">
          <Link
            href={topicHref(
              topic.id,
              explained ? (topic.version ?? undefined) : undefined,
            )}
            scroll={false}
            className="community-result"
          >
            <h3>{topic.title}</h3>
            {topic.preview && <p className="line-clamp-2">{topic.preview}</p>}
          </Link>
          <div className="community-meta mt-3">
            {!params.person && <BylineLink person={topic.author} />}
            {topic.group && !params.group && (
              <Link
                href={communityHref({ group: topic.group.id })}
                scroll={false}
              >
                {topic.group.name}
              </Link>
            )}
            <Published at={topic.createdAt} />
            <span className="inline-flex items-center gap-1">
              <IconMessages size={16} aria-hidden="true" />
              {topic.replies === 1
                ? tr("1 reply")
                : tr("{{total}} replies", { total: topic.replies })}
            </span>
            {topic.version && (
              <Link
                className="community-accent inline-flex items-center gap-1"
                href={topicHref(topic.id, topic.version)}
                scroll={false}
              >
                <IconBook2 aria-hidden="true" size={16} />
                {explained
                  ? tr("Version {{version}}", { version: topic.version })
                  : tr("Shared explanation")}
              </Link>
            )}
          </div>
        </article>
      )}
    </Collection>
  );
}
