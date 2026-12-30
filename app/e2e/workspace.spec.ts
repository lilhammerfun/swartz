/** Exercise real Next.js navigation with a private, deterministic account and no model calls. */
import { expect, test, type Page } from "@playwright/test";

const project = {
  id: "53c37b00-7105-4bd7-a7da-aa98832b082e",
  title: "Graph theory",
  autoName: false,
  background: "",
  showAnswerPreview: true,
  answerPreviewLines: 3,
};
const id = "381fb6de-0314-435b-8304-333893dbc89f";
const thread = {
  id,
  rootThreadId: id,
  projectId: project.id,
  title: "Matching",
  annotation: null,
  selectedText: null,
  sourceThreadId: null,
  sourceMessageId: null,
};
const child = {
  ...thread,
  id: "63766c5a-7c19-4f02-a34c-88925ac05d8c",
  title: "A follow-up",
  sourceThreadId: id,
  annotation: { kind: "history" },
};
const chat = "/chat/?project=" + project.id + "&thread=" + id;
const compose = "/chat/?project=" + project.id + "&new=1";
const book = "projects/" + project.id + "/textbook";
const chapter = "/textbook/?project=" + project.id + "&section=" + id;
const section = {
  id,
  title: "Paths",
  level: 1,
  markdown: Array.from(
    { length: 100 },
    (_, index) => "Path number " + index,
  ).join("\n\n"),
};
const note = { id, title: "Study notes", version: 1 };
const createdAt = "2026-01-01T10:00:00Z";
const discussion = {
  id,
  title: "Switching assignments",
  markdown: "Can we match both tasks?",
  author: { id: child.id, name: "Robin" },
  group: null,
  source: null,
  links: [],
  replies: [],
  summary: { version: 1, markdown: "Reverse the path. The other edge stays." },
  history: [{ version: 1, author: { id: child.id, name: "Robin" }, createdAt }],
  createdAt,
};

/** Serve only the reads and visit events supported by this fixture. */
async function account(page: Page, unread = () => 0) {
  const paths: string[] = [];
  const items = { items: [] };
  const responses: Record<string, unknown> = {
    session: {
      id,
      get inboxUnread() {
        return unread();
      },
      login: "student",
      displayName: "Student",
      identities: [{ provider: "email", label: "student@example.test" }],
      reading: { themedDiagrams: true },
    },
    projects: { items: [project] },
    "community/me": { profile: null, groups: [], following: [] },
    "community/topics": {
      items: [
        { ...discussion, preview: discussion.markdown, replies: 0, version: 1 },
      ],
      nextOffset: null,
    },
    "community/groups": { items: [], nextOffset: null },
    ["community/topics/" + id]: discussion,
    ["projects/" + project.id + "/resume"]: {
      goal: null,
      hasPlan: false,
      overview: null,
      total: 0,
      explained: 0,
      next: null,
      last: null,
    },
    ["projects/" + project.id + "/study/activity"]: {
      start: "2026-01-01",
      end: "2026-01-10",
      days: [],
    },
    "auth/methods": { github: true, google: true, email: true },
    ["projects/" + project.id + "/search"]: { items: [], nextOffset: null },
    favorites: items,
    notes: { items: [{ ...note, preview: "An alternating path" }] },
    ["notes/" + id]: { ...note, markdown: "An alternating path" },
    "model-providers": items,
    "model-connections": {
      items: [
        { id, label: "Local", providerId: "deepseek", keySuffix: "test" },
      ],
      defaultModel: { connectionId: id, modelId: "deepseek-flash" },
    },
    ["model-connections/" + id + "/capabilities"]: {
      models: [{ id: "deepseek-flash", label: "Flash", tools: true }],
      webConnection: null,
    },
    threads: { items: [thread], nextCursor: null },
    ["threads/" + id]: thread,
    ["threads/" + child.id]: child,
    ["threads/" + child.id + "/messages"]: {
      items: [],
      runs: [],
      branches: [],
    },
    ["threads/" + id + "/messages"]: { items: [], runs: [], branches: [] },
    ["threads/" + id + "/related-threads"]: {
      items: [child],
      nextCursor: null,
    },
    "background-tasks": {
      savedDrafts: [],
      jobs: [
        {
          id,
          projectId: project.id,
          projectTitle: project.title,
          source: "draft",
          status: "writing",
          createdAt,
          started: true,
          progress: { completed: 1, total: 3 },
        },
        {
          id: child.id,
          projectId: child.id,
          projectTitle: "Algebra",
          source: "revision",
          status: "proposed",
          createdAt,
          published: true,
        },
      ],
    },
    [book]: {
      id,
      version: 1,
      manuscript: { title: project.title, sections: [section] },
      history: [
        { version: 1, edition: "1.0.0", characterCount: 12345, createdAt },
      ],
      discussions: [],
      jobs: [],
      images: {},
    },
    [book + "/status"]: {
      version: 1,
      title: project.title,
      edition: "1.0.0",
      characterCount: 12345,
      publishedAt: createdAt,
      jobs: [],
    },
    [book + "/sections"]: [
      { id, title: section.title, depth: 0, lastOpenedAt: null },
    ],
  };
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const key = new URL(req.url()).pathname.slice("/api/v1/".length);
    if (key === "web-vitals") return route.fulfill({ status: 204 });
    paths.push(key);
    if (
      req.method() === "POST" &&
      (key.endsWith("/open") || key.endsWith("/leave"))
    )
      return route.fulfill({ status: 204 });
    if (!(key in responses))
      return route.fulfill({ status: 404, json: { code: "not_found" } });
    await route.fulfill({ json: responses[key] });
  });
  return paths;
}

test("Web search follows the model or an explicitly selected Tavily key", async ({
  page,
}) => {
  await account(page);
  let selected: string | null = null;
  let suffix: string | null = null;
  await page.route("**/api/v1/web-settings", async (route) => {
    if (route.request().method() === "PUT") {
      const input = route.request().postDataJSON();
      selected = input.provider === "none" ? null : input.provider;
      if (input.apiKey) suffix = input.apiKey.slice(-4);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: {
        selected: selected && { provider: selected },
        tavilyKeySuffix: suffix,
      },
    });
  });
  await page.goto("/settings/?section=web");
  const form = page
    .locator("form")
    .filter({ hasText: "Allow the agent to search the web" });
  const save = form.getByRole("button", { name: "Save settings" });
  await form.getByRole("checkbox").check();
  await expect(
    form.getByRole("radio", { name: "Current model" }),
  ).toBeChecked();
  await form.getByText("External service (Tavily)").click();
  await expect(form.getByRole("combobox")).toHaveCount(0);
  await expect(form.getByText(/DeepSeek/)).toHaveCount(0);
  await form.getByLabel("Tavily API key").fill("tvly-fixture-1234");
  await save.click();
  await expect(page.getByText("••••1234")).toBeVisible();
  expect(selected).toBe("tavily");
  await form.getByText("Current model", { exact: true }).click();
  await save.click();
  await expect(page.getByText("Inactive", { exact: true })).toBeVisible();
  expect(selected).toBe("model");
  await form.getByRole("checkbox").uncheck();
  await save.click();
  await expect(save).toBeDisabled();
  await expect.poll(() => selected).toBeNull();
});

test("The toolbar preserves project identity across jobs and reviews", async ({
  page,
}) => {
  await account(page);
  await page.goto(chat);
  await page.getByRole("button", { name: "Background tasks" }).click();
  const panel = page.getByRole("dialog", { name: "Background tasks" });
  await expect(panel.getByText(project.title)).toBeVisible();
  await expect(panel.getByRole("progressbar")).toBeVisible();
  await expect(panel.getByRole("link", { name: /Algebra/ })).toHaveAttribute(
    "href",
    "/textbook/?project=" + child.id + "&compare=" + child.id,
  );
});

test("Library and textbook home show the published character count", async ({
  page,
}) => {
  await account(page);
  await page.goto("/textbook/");
  await expect(page.getByText("12,345 characters")).toBeVisible();
  await page.getByRole("link", { name: /12,345 characters/ }).click();
  await expect(
    page.locator(".edition-meta").getByText("12,345 characters"),
  ).toBeVisible();
});

for (const url of [chat, compose]) {
  test(
    "Keep an unsent prompt across Library navigation from " +
      (url === chat ? "an existing chat" : "a new chat"),
    async ({ page }) => {
      const paths = await account(page);
      await page.goto(url);
      const input = page.locator(".primary-pane textarea:visible").first();
      await input.fill("How does matching work?");
      await page.getByRole("button", { name: "Library", exact: true }).click();
      await expect(page).toHaveURL(/\/favorites\/$/);
      await page
        .getByRole("link", { name: "Notes", exact: true })
        .first()
        .click();
      await expect(page).toHaveURL(/\/notes\/$/);
      await page
        .getByRole("link", { name: "Textbooks", exact: true })
        .first()
        .click();
      await expect(page).toHaveURL(/\/textbook\/$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/notes\/$/);
      await page.getByRole("button", { name: "Learning", exact: true }).click();
      await expect(page).toHaveURL(url);
      await expect(input).toHaveValue("How does matching work?");
      if (url === chat)
        await expect
          .poll(() => paths.filter((key) => key.endsWith("/leave")).length)
          .toBe(1);
      expect(paths.filter((key) => key === "session")).toHaveLength(1);
      expect(paths.some((key) => key.endsWith("/runs"))).toBe(false);
    },
  );
}

test("Home and new chat keep independent drafts for the same project", async ({
  page,
}) => {
  const paths = await account(page);
  const home = "/chat/?project=" + project.id;
  await page.goto(home);
  const input = page.locator(".primary-pane textarea:visible").first();
  await input.fill("Question on the home page");
  await page.getByRole("link", { name: "New chat", exact: true }).click();
  await expect(input).toHaveValue("");
  await input.fill("Separate draft");
  await page.goBack();
  await expect(page).toHaveURL(home);
  await expect(input).toHaveValue("Question on the home page");
  await page.goForward();
  await expect(input).toHaveValue("Separate draft");
  expect(paths.some((key) => key.endsWith("/runs"))).toBe(false);
});

test("A private invitation stays pending after reading and opens the group only on acceptance", async ({
  page,
}) => {
  const group = {
    id: project.id,
    name: "OpenSwartz",
    private: true,
    ownerId: child.id,
  };
  const profile = { id, name: "Alex", bio: "Rust" };
  let pending = true;
  let unread = true;
  await account(page, () => (pending && unread ? 1 : 0));
  await page.route("**/api/v1/community/me", (route) =>
    route.fulfill({
      json: {
        profile,
        following: [],
        groups: pending ? [] : [group],
      },
    }),
  );
  await page.route("**/api/v1/inbox?*", (route) =>
    route.fulfill({
      json: {
        items:
          pending &&
          (unread ||
            new URL(route.request().url()).searchParams.get("filter") !==
              "unread")
            ? [
                {
                  kind: "invitation",
                  id,
                  unread,
                  createdAt,
                  groupId: group.id,
                  title: group.name,
                  actor: "Robin",
                },
              ]
            : [],
        nextOffset: null,
      },
    }),
  );
  await page.route("**/api/v1/inbox/read", (route) => {
    expect(route.request().method()).toBe("PUT");
    unread = false;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/community/invitations/" + id, (route) => {
    expect(route.request().method()).toBe("PUT");
    pending = false;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/community/groups/" + group.id, (route) =>
    route.fulfill({
      json: {
        ...group,
        description: "Our project",
        members: [{ ...profile, invited: false }],
      },
    }),
  );
  await page.goto("/community/");
  const inbox = page.getByRole("button", { name: "Inbox", exact: true });
  await expect(inbox).toHaveAccessibleDescription("Unread messages (1)");
  await expect(
    page.getByRole("button", { name: "Accept invitation" }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: group.name })).toHaveCount(0);
  await inbox.click();
  await expect(page.getByText(group.name)).toBeVisible();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(inbox).not.toHaveAccessibleDescription("Unread messages (1)");
  await page.getByRole("link", { name: "Unread", exact: true }).click();
  await expect(page.getByText("No unread messages.")).toBeVisible();
  await page.getByRole("link", { name: "Needs action" }).click();
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page).toHaveURL("/community/?group=" + group.id);
  await expect(page.getByRole("heading", { name: group.name })).toBeVisible();
  await expect(page.getByRole("link", { name: group.name })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const path = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(
    path.getByRole("link", { name: "Study groups" }),
  ).toHaveAttribute("href", "/community/?view=groups");
  await page.getByRole("link", { name: "Explanations", exact: true }).click();
  await expect(page).toHaveURL(
    "/community/?group=" + group.id + "&view=explanations",
  );
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Explanations", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: /Switching assignments/ }).click();
  await expect(page).toHaveURL("/community/?topic=" + id + "&version=1");
  await inbox.click();
  await expect(page.getByText("No messages yet.")).toBeVisible();
});

test("Opening a reply from the inbox acknowledges it and highlights the exact response", async ({
  page,
}) => {
  let unread = true;
  await account(page, () => (unread ? 1 : 0));
  const reply = {
    id: child.id,
    author: discussion.author,
    createdAt,
    parentId: null,
    quote: null,
    markdown: "Try a smaller test case.",
  };
  await page.route("**/api/v1/community/topics/" + id, (route) =>
    route.fulfill({ json: { ...discussion, replies: [reply] } }),
  );
  await page.route("**/api/v1/inbox?*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: reply.id,
            kind: "reply",
            unread,
            createdAt,
            topicId: id,
            title: discussion.title,
            actor: reply.author.name,
            preview: reply.markdown,
          },
        ],
        nextOffset: null,
      },
    }),
  );
  await page.route("**/api/v1/inbox/" + reply.id + "/read", (route) => {
    expect(route.request().method()).toBe("PUT");
    unread = false;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/inbox/");
  await page.getByRole("link", { name: /Robin replied to you/ }).click();
  await expect(page).toHaveURL(
    "/community/?topic=" + id + "&reply=" + reply.id,
  );
  await expect(page.locator(".community-reply[data-highlight]")).toContainText(
    reply.markdown,
  );
  await expect(
    page.getByRole("button", { name: "Inbox", exact: true }),
  ).not.toHaveAccessibleDescription("Unread messages (1)");
  expect(unread).toBe(false);
});

test("A guest can open a cited explanation without loading private workspace data", async ({
  page,
}) => {
  const paths = await account(page);
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({ status: 401, json: { code: "unauthorized" } }),
  );
  await page.goto("/community/?topic=" + id + "&version=1");
  await expect(page.getByText(discussion.summary.markdown)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  expect(paths).toEqual(["community/topics/" + id]);
});

test("Only the previewed answer leaves the private conversation", async ({
  page,
}) => {
  await account(page);
  await page.route("**/api/v1/community/me", (route) =>
    route.fulfill({
      json: {
        profile: { ...discussion.author, bio: "" },
        groups: [],
        following: [],
      },
    }),
  );
  await page.route("**/threads/" + id + "/messages", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "q",
            kind: "user",
            seq: 1,
            text: "My private question",
            runId: null,
          },
          {
            id: "answer",
            kind: "assistant",
            seq: 2,
            text: "Two assignments. Private details.",
            runId: "r",
            canBranch: true,
          },
        ],
        runs: [
          {
            id: "r",
            userMessageId: "q",
            threadId: id,
            status: "succeeded",
            partialOutput: [],
            revision: 1,
            tools: [],
          },
        ],
        branches: [],
      },
    }),
  );
  const publications: unknown[] = [];
  await page.route("**/api/v1/community/topics", (route) => {
    publications.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { id } });
  });
  await page.goto(chat);
  await page
    .getByRole("group", { name: "Answer actions" })
    .getByRole("button", { name: "Share to community" })
    .click();
  const dialog = page.getByRole("dialog");
  const content = dialog.getByRole("textbox", { name: "Content" });
  await expect(content).toHaveValue("Two assignments. Private details.");
  await dialog
    .getByRole("textbox", { name: "Discussion title" })
    .fill("Matching tasks");
  await content.fill("Two assignments.");
  await dialog.getByRole("button", { name: "Preview" }).click();
  await expect(dialog).toContainText("Two assignments.");
  await expect(dialog).not.toContainText("Private details");
  expect(publications).toEqual([]);
  await dialog.getByRole("button", { name: "Publish publicly" }).click();
  await expect(page).toHaveURL("/community/?topic=" + id);
  expect(publications).toEqual([
    { title: "Matching tasks", markdown: "Two assignments.", groupId: null },
  ]);
});

test("Adding a community passage keeps the current project draft unsent", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto(compose);
  const input = page.locator(".primary-pane textarea:visible").first();
  await input.fill("My existing question");
  await page.getByRole("button", { name: "Community", exact: true }).click();
  await page.getByRole("link", { name: "Discussions", exact: true }).click();
  await page.getByRole("link", { name: /Switching assignments/ }).click();
  const paragraph = page.locator(".community-explanation p").first();
  await paragraph.evaluate((p) => {
    const text = p.firstChild!;
    window
      .getSelection()!
      .setBaseAndExtent(text, 0, text, "Reverse the path.".length);
  });
  await page
    .getByRole("group", { name: "Selected passage actions" })
    .getByRole("button", { name: "Bring to learning" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Reverse the path.");
  await expect(dialog).not.toContainText("other edge");
  await dialog.getByRole("button", { name: "Continue in a chat" }).click();
  await dialog.getByRole("button", { name: "Add to chat draft" }).click();
  await expect(page).toHaveURL(compose);
  await expect(input).toHaveValue("My existing question");
  await expect(page.locator(".primary-pane")).toContainText(discussion.title);
  expect(paths.some((key) => key.endsWith("/runs"))).toBe(false);
});

test("A private note citation previews the chosen version and position before insertion", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/community/?topic=" + id);
  await page
    .locator(".community-explanation")
    .getByRole("button", { name: "Bring to learning" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add to a private note" }).click();
  await dialog
    .getByRole("combobox", { name: "Browse notes" })
    .selectOption("all");
  await dialog.getByRole("button", { name: note.title }).click();
  const preview = dialog.getByRole("region", { name: "Insertion preview" });
  await expect(preview).toContainText("An alternating path");
  await expect(preview).toContainText("Switching assignments (Robin)");
  await expect(preview).toContainText("topic=" + id + "&version=1");
  await expect(
    dialog.getByRole("button", { name: "Suggest a location" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(paths).not.toContain("projects");
  expect(paths).not.toContain("notes/suggest");
  expect(paths.filter((key) => key === "notes/" + id)).toHaveLength(1);
});

test("The public login screen does not request private data", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: /GitHub/ })).toBeVisible();
  expect(paths).toEqual([]);
});

test("Appearance loads only the session until project search opens", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/settings/?section=appearance");
  await expect(
    page.getByRole("heading", { name: "Appearance" }).first(),
  ).toBeVisible();
  expect(paths).toEqual(["session"]);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByPlaceholder(/Graph theory/)).toBeVisible();
  await expect
    .poll(() => paths)
    .toEqual(["session", "projects", "projects/" + project.id + "/search"]);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Models", exact: true }).click();
  await expect(page).toHaveTitle("Models");
  await expect
    .poll(() => paths)
    .toContain("model-connections/" + id + "/capabilities");
});

/** Replay the server's writing permissions and cohort summary after a refresh. */
async function writingApproval(
  page: Page,
  enoughData: boolean,
  {
    research = false,
    review = true,
    modelId = "deepseek-flash",
    rewrite = false,
    adapt = false,
    change = "",
  } = {},
) {
  await account(page);
  const author = {
    connectionId: id,
    modelId,
    adapt,
    ...(rewrite && { rewrite }),
    webConnection: research ? { provider: "deepseek", connectionId: id } : null,
  };
  const goal = change === "goal" || change === "both";
  const plan = change === "plan" || change === "both";
  const sections = plan ? 11 : 24;
  const question = {
    question: "Write the Temporal Cookbook",
    projectId: project.id,
    previousTitles: {},
    options: [],
    draft: {
      goal: goal ? "Implement workflows in Rust." : null,
      plan: plan
        ? {
            overview: "From tasks to replay.",
            nodes: Array.from({ length: sections }, (_, i) => ({
              depth: 0,
              title: "Topic " + (i + 1),
              markdown: "A new example.",
            })),
          }
        : null,
      ...(change && {
        goalVersion: 1,
        planVersion: 1,
        release: {
          from: "0.1.0",
          to: goal ? "1.0.0" : "0.2.0",
          impact: goal ? "major" : "minor",
        },
      }),
    },
    writing: {
      author,
      sections,
      review,
      comparison: {
        workload: {
          kind: rewrite ? "rewrite" : adapt ? "adapt" : change ? "fill" : "new",
          sections: change === "plan" ? 9 : sections,
          research,
        },
        distribution: enoughData
          ? {
              count: 30,
              percentiles: [
                110000, 120000, 130000, 140000, 150000, 160000, 160000, 170000,
                170000, 180000, 190000, 190000, 200000, 210000, 220000, 230000,
                240000, 260000, 280000,
              ],
            }
          : null,
      },
    },
  };
  await openApproval(page, question, "Write the book.");
  return author;
}

/** Load a server-owned proposal so the browser can only submit a decision. */
async function openApproval(page: Page, question: object, text: string) {
  const run = {
    id: "run",
    threadId: id,
    userMessageId: "q",
    revision: 1,
    status: "running",
    partialOutput: [],
    tools: [],
    questions: { approval: question },
  };
  await page.route("**/threads/" + id + "/messages", (route) =>
    route.fulfill({
      json: {
        items: [{ id: "q", kind: "user", seq: 1, text }],
        runs: [run],
        branches: [],
      },
    }),
  );
  await page.route("**/runs/run/events", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto(chat);
}

test("One proposal can return a written explanation without authorizing either document or a book", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await account(page);
  const replies: unknown[] = [];
  await page.route("**/runs/run/questions/approval", (route) => {
    replies.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await openApproval(
    page,
    {
      question: "Learn scheduling through experiments?",
      projectId: project.id,
      previousTitles: {},
      options: [],
      draft: {
        goal: "Understand operating systems.",
        plan: {
          overview: "From programs to processes.",
          nodes: [{ title: "Processes", depth: 0, markdown: "Run a program." }],
        },
      },
      writing: {
        author: { connectionId: id, modelId: "deepseek-flash" },
        sections: 1,
        review: true,
      },
    },
    "I want to learn OS fundamentals.",
  );
  const card = page.getByRole("region", { name: "Your input requested" });
  const confirm = card.getByRole("button", { name: "Confirm", exact: true });
  const feedback = card.getByRole("textbox");
  const discussion = card.getByRole("radio", { name: "Continue discussion" });
  await expect(page.getByRole("textbox")).toHaveCount(1);
  await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await card.getByRole("button", { name: /Proposed plan/ }).click();
  await expect(card).toContainText("From programs to processes.");
  await discussion.check();
  await feedback.fill("  ");
  await expect(confirm).toBeDisabled();
  const message = "为什么先讲调度？\n我更想先弄清程序是怎么运行的。";
  await feedback.fill(message);
  const write = card.getByRole("radio", {
    name: /Approve goal and plan and write textbook/,
  });
  await write.check();
  await card.getByRole("radio", { name: "Save goal and plan only" }).check();
  await card.getByRole("radio", { name: "Decline" }).check();
  await expect(feedback).toHaveValue(message);
  await feedback.fill(message + "请保留目标。");
  await expect(discussion).toBeChecked();
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(replies).toEqual([]);
  await confirm.click();
  await expect
    .poll(() => replies)
    .toEqual([
      {
        decision: "answer",
        feedback: message + "请保留目标。",
        confirmGoal: false,
      },
    ]);
});

for (const action of ["Skip", "Decline"] as const) {
  test(
    action + " leaves writing and unsubmitted feedback out of the decision",
    async ({ page }) => {
      await writingApproval(page, false, { rewrite: true });
      const replies: unknown[] = [];
      await page.route("**/runs/run/questions/approval", (route) => {
        replies.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      });
      const card = page.getByRole("region", { name: "Your input requested" });
      await card.getByRole("textbox").fill("Unsent note");
      await card
        .getByRole("radio", {
          name: action === "Skip" ? "Approve full rewrite" : "Decline",
        })
        .check();
      expect(replies).toEqual([]);
      await card
        .getByRole("button", {
          name: action === "Skip" ? "Skip" : "Confirm",
          exact: true,
        })
        .click();
      await expect
        .poll(() => replies)
        .toEqual([
          {
            decision: action === "Skip" ? "defer" : "decline",
            feedback: "",
            confirmGoal: false,
          },
        ]);
    },
  );
}

test("Local revision approval shows exact scope and sends no book grant", async ({
  page,
}) => {
  await account(page);
  await openApproval(
    page,
    {
      question: "Revise the example and the summary?",
      projectId: project.id,
      previousTitles: {},
      options: [],
      draft: {
        revisions: [
          {
            key: "n1",
            target: "1 Rules",
            passage: "**Example**",
            occurrence: 2,
            change: "Replace the duplicate.",
          },
          { key: "n3", target: "2.1 Summary", change: "Rewrite the summary." },
        ],
      },
    },
    "Revise just these two places.",
  );
  const card = page.getByRole("region", { name: "Your input requested" });
  await expect(card).toContainText("1 Rules");
  await expect(card).toContainText("Replace only this text (occurrence 2)");
  await expect(card).toContainText("**Example**");
  await expect(card).toContainText("2.1 Summary");
  await expect(card).toContainText(
    "Only this heading’s body, excluding subsections",
  );
  await expect(
    card.getByRole("radio", { name: /write textbook|full rewrite/i }),
  ).toHaveCount(0);
  let submitted: unknown;
  await page.route("**/runs/run/questions/approval", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ status: 204 });
  });
  await card.getByRole("radio", { name: "Approve revision" }).check();
  expect(submitted).toBeUndefined();
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect
    .poll(() => submitted)
    .toEqual({ decision: "approve", feedback: "", confirmGoal: false });
});

test("Full rewrite approval identifies coverage and review before publication", async ({
  page,
}) => {
  await writingApproval(page, false, { rewrite: true });
  await expect(
    page.getByRole("radio", { name: "Approve full rewrite" }),
  ).toHaveAccessibleDescription(
    /Rewrite all 24 sections.*Review before publication/,
  );
});

test("Changing a goal alone can leave the proposed revision unfunded", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await writingApproval(page, false, { change: "goal", adapt: true });
  const save = "Save goal only";
  const revise = page.getByRole("radio", {
    name: "Save and revise as needed",
  });
  await expect(revise).toHaveAccessibleDescription(
    /Revise as needed across 24 sections.*Review before publication/,
  );
  const replies: unknown[] = [];
  await page.route("**/runs/run/questions/approval", (route) => {
    replies.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await revise.check();
  await page.getByRole("radio", { name: save }).check();
  expect(replies).toEqual([]);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => replies)
    .toEqual([{ decision: "approve", feedback: "", confirmGoal: true }]);
});

test("A course rewrite requires the same writing choice through goal confirmation", async ({
  page,
}) => {
  const author = await writingApproval(page, false, {
    change: "both",
    rewrite: true,
  });
  const replies: unknown[] = [];
  await page.route("**/runs/run/questions/approval", (route) => {
    replies.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  const name = "Save and rewrite textbook";
  await expect(
    page.getByRole("radio", { name: "Save goal and plan only" }),
  ).toBeVisible();
  await page.getByRole("radio", { name }).check();
  await expect(
    page.getByRole("region", { name: "Your input requested" }),
  ).toContainText("1.0.0");
  expect(replies).toEqual([]);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => replies)
    .toEqual([
      {
        decision: "approve",
        feedback: "",
        confirmGoal: true,
        writeDraft: author,
      },
    ]);
});

test("A plan extension distinguishes the missing chapters from the full scope", async ({
  page,
}) => {
  await writingApproval(page, false, { change: "plan" });
  await expect(
    page.getByRole("radio", { name: "Save plan only" }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "Save and fill gaps" }),
  ).toHaveAccessibleDescription(
    /Fill 9 of 11 sections.*Review before publication/,
  );
});

test("Show 30-day usage before approving a writing task", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const author = await writingApproval(page, true);
  let submitted: unknown;
  await page.route("**/runs/run/questions/approval", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ status: 204 });
  });
  const chart = page.getByRole("figure");
  await expect(chart).toContainText("Estimated 180K tokens");
  await expect(chart).toContainText("30 matching tasks");
  await expect(chart).toContainText("last 30 days");
  const curve = chart.getByRole("img", {
    name: "Total tokens per task, 10% 120K, 50% 180K, 90% 260K",
  });
  const approval = page.getByRole("radio", {
    name: "Approve and write textbook",
  });
  await expect(approval).toHaveAccessibleDescription(
    /New book with 24 sections\s+deepseek-flash.*Review before publication/,
  );
  const card = page.getByRole("region", { name: "Your input requested" });
  await expect(
    card
      .getByText(author.modelId, { exact: true })
      .locator('use[href="/model-logos.svg#deepseek"]'),
  ).toBeVisible();
  await expect(curve.locator("polyline")).toBeVisible();
  for (const value of ["10%", "50%", "90%", "120K", "180K", "260K"])
    await expect(curve.getByText(value, { exact: true })).toBeVisible();
  expect(await chart.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await expect(card.getByRole("textbox")).toHaveCount(1);
  await approval.check();
  expect(submitted).toBeUndefined();
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect
    .poll(() => submitted)
    .toEqual({
      decision: "approve",
      feedback: "",
      confirmGoal: false,
      writeDraft: author,
    });
});

test("A sparse comparison never shows zero or a fabricated estimate", async ({
  page,
}) => {
  const author = await writingApproval(page, false, {
    research: true,
    review: false,
    modelId: "private-author",
  });
  await expect(
    page
      .getByText(author.modelId, { exact: true })
      .locator('use[href="/model-logos.svg#deepseek"]'),
  ).toBeVisible();
  await expect(
    page.getByText("Not enough matching tasks in the last 30 days"),
  ).toBeVisible();
  await expect(page.getByRole("figure")).toHaveCount(0);
  const approval = page.getByRole("radio", {
    name: "Approve and write textbook",
  });
  await expect(approval).toHaveAccessibleDescription(
    /Web search allowed.*Auto-publish to private textbook/,
  );
  await expect(approval).toBeEnabled();
});

/** The account profile has its own read, explicit save and editable clear action. */
test("Edit and clear cross-project learning memory", async ({ page }) => {
  const paths = await account(page);
  let profile = "I know Rust.";
  await page.route("**/api/v1/learner-profile", async (route) => {
    if (route.request().method() === "PUT") {
      profile = route.request().postDataJSON().profile;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { profile } });
  });
  await page.goto("/settings/?section=appearance");
  await page.getByRole("link", { name: "Learning memory" }).click();
  const field = page.getByLabel("Personal learning profile");
  await expect(field).toHaveValue("I know Rust.");
  await field.fill("I prefer Rust examples.");
  const save = page.getByRole("button", { name: "Save settings" });
  await save.click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue("I prefer Rust examples.");
  await page.getByRole("button", { name: "Clear profile" }).click();
  expect(profile).toBe("I prefer Rust examples.");
  await save.click();
  await expect.poll(() => profile).toBe("");
  expect(paths.every((path) => path === "session")).toBe(true);
});

test("Notes open by account and do not load models or chat history", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/notes/");
  await expect(
    page.getByRole("link", { name: /Study notes/ }).first(),
  ).toBeVisible();
  expect(paths.toSorted()).toEqual(["favorites", "notes", "session"]);
  await page
    .getByRole("link", { name: /Study notes/ })
    .first()
    .click();
  await expect(page).toHaveTitle("Study notes");
  await expect(page.locator(".cm-content").first()).toContainText(
    "An alternating path",
  );
  await expect.poll(() => paths).toContain("notes/" + id + "/open");
  expect(paths).not.toContain("threads");
  expect(paths).not.toContain("model-connections");
});

test("A chapter deep link restores its reading position after navigating away", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto(chapter);
  const scroller = page.locator(".book-scroll").first();
  await expect(scroller).toContainText("Path number 75");
  await scroller.evaluate((el) => {
    el.scrollTop = 540;
  });
  await expect(scroller).toHaveJSProperty("scrollTop", 540);
  await page.getByRole("link", { name: "Notes", exact: true }).first().click();
  await expect(page).toHaveTitle("Notes");
  await page.goBack();
  await expect(page).toHaveURL(chapter);
  await expect(scroller).toHaveJSProperty("scrollTop", 540);
  expect(paths).not.toContain("threads");
  expect(paths).not.toContain("model-connections");
});

test("A support chapter survives fullscreen, Library navigation and reload", async ({
  page,
}) => {
  await account(page);
  await page.goto(chat);
  await page.getByRole("button", { name: "Expand support pane" }).click();
  const support = page.locator("#support-pane");
  await support.getByRole("button", { name: /Paths/ }).first().click();
  await expect(support).toContainText("Path number 75");
  await support.getByRole("button", { name: "Full screen" }).click();
  await expect(page.locator(".primary-pane textarea").first()).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".primary-pane textarea").first()).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(page).toHaveTitle("Favorites");
  await page.getByRole("button", { name: "Learning", exact: true }).click();
  await expect(support).toContainText("Path number 75");
  await page.reload();
  await expect(support).toContainText("Path number 75");
  await expect(page).toHaveURL(chat);
});

test("Retry a failed project read without restarting the session", async ({
  page,
}) => {
  const paths = await account(page);
  await page.route(
    "**/api/v1/projects",
    (route) => route.fulfill({ status: 503, json: { code: "unavailable" } }),
    { times: 1 },
  );
  await page.goto("/textbook/");
  await page.getByRole("button", { name: "Retry projects" }).click();
  await expect(
    page.getByRole("link", { name: /Graph theory/ }).first(),
  ).toBeVisible();
  expect(paths.filter((key) => key === "session")).toHaveLength(1);
  expect(paths).not.toContain("model-connections");
});

test("Resolve a saved thread URL and keep the model request unsent", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/chat/?thread=" + id);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/chat/" &&
      url.searchParams.get("project") === project.id &&
      url.searchParams.get("thread") === id,
  );
  await expect(page).toHaveTitle("Matching");
  expect(paths.filter((key) => key === "threads/" + id)).toHaveLength(1);
  expect(paths.some((key) => key.endsWith("/runs"))).toBe(false);
});

test("The mobile drawer switches areas and restores the blank composer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await account(page);
  await page.goto(compose);
  const input = page.locator(".primary-pane textarea:visible").first();
  await input.fill("Draft on mobile");
  const sidebar = page.getByRole("button", { name: "Open sidebar" });
  await sidebar.click();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(page).toHaveTitle("Favorites");
  await page.getByRole("link", { name: "Notes", exact: true }).first().click();
  await expect(page).toHaveTitle("Notes");
  await sidebar.click();
  await page.getByRole("button", { name: "Learning", exact: true }).click();
  await expect(page).toHaveURL(compose);
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("Draft on mobile");
});

test("A missing thread can be left through the project picker", async ({
  page,
}) => {
  await account(page);
  await page.goto("/chat/?thread=" + project.id);
  await expect(
    page.getByRole("heading", { name: "Chat unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "New chat", exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Graph theory/ }).first(),
  ).toBeVisible();
});

test("Settings return to the open follow-up and preserve both composers", async ({
  page,
}) => {
  const paths = await account(page);
  await page.goto("/chat/?thread=" + child.id);
  const primary = page.locator(".primary-pane textarea:visible").first();
  const support = page.locator("#support-pane textarea:visible").first();
  await primary.fill("Parent prompt");
  await support.fill("Child prompt");
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveTitle("Account");
  await page.getByRole("link", { name: "Back to OpenSwartz" }).click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("thread") === child.id,
  );
  await expect(primary).toHaveValue("Parent prompt");
  await expect(support).toHaveValue("Child prompt");
  for (const thread of [id, child.id])
    expect(
      paths.filter((key) => key === "threads/" + thread + "/leave"),
    ).toHaveLength(1);
  expect(paths.some((key) => key.endsWith("/runs"))).toBe(false);
});

test("The OAuth return link opens the original chapter", async ({ page }) => {
  await account(page);
  await page.addInitScript(
    (target) => sessionStorage.setItem("swartz-login-return", target),
    chapter,
  );
  await page.goto("/chat/");
  await expect(page).toHaveURL(chapter);
  await expect(page.locator(".book-scroll").first()).toContainText(
    "Path number 75",
  );
});
