/** Show all available installers with the same prominence on every device. */
const assets = new URL(".", document.currentScript.src);
const releases = "https://github.com/lilhammerfun/swartz/releases";
const english = document.documentElement.lang === "en";

/** A chip label is meaningful in its row. Include the platform when read in isolation. */
function installer(name, chip, file, base) {
  const link = document.createElement("a");
  link.textContent = chip;
  link.href = new URL(file, base).href;
  link.className = "nav-outline";
  link.setAttribute(
    "aria-label",
    english ? `Download for ${name} (${chip})` : `下载 ${name} 版（${chip}）`,
  );
  return link;
}

/** Group direct links by platform without inferring unpublished builds or a Mac's chip. */
function renderDownloads(release) {
  const tag = "desktop-v" + release.version;
  const base = releases + "/download/" + tag + "/";
  const list = document.querySelector("#installers");
  for (const [id, name, extension] of [
    ["macos", "macOS", ".dmg"],
    ["windows", "Windows", ".exe"],
    ["linux", "Linux", ".deb"],
  ]) {
    const files = release[id];
    const row = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = name;
    row.append(label);
    if (files) {
      const format = document.createElement("span");
      format.textContent = extension;
      label.append(format);
      const links = document.createElement("div");
      if (typeof files === "string") {
        links.append(
          installer(name, id === "macos" ? "Universal" : "x64", files, base),
        );
      } else {
        if (files.arm64)
          links.append(
            installer(
              name,
              english ? "Apple silicon" : "Apple 芯片",
              files.arm64,
              base,
            ),
          );
        if (files.x64) links.append(installer(name, "Intel", files.x64, base));
      }
      row.append(links);
    } else {
      const pending = document.createElement("span");
      pending.textContent = english ? "Not yet available" : "暂未发布";
      row.append(pending);
    }
    list.append(row);
  }
  document.querySelector(".release-note").hidden = false;
  const version = document.querySelector(".version");
  version.textContent = "v" + release.version;
  version.href = releases + "/tag/" + tag;
  version.title = english ? "Release notes" : "更新日志";
  version.setAttribute("aria-label", version.title + " " + version.textContent);
}

fetch(new URL("desktop-release.json", assets))
  .then((response) => {
    if (!response.ok) throw new Error("Release unavailable");
    return response.json();
  })
  .then(renderDownloads)
  .catch(() => {
    const note = document.querySelector(".release-note");
    note.hidden = false;
    note.textContent = english
      ? "Downloads are unavailable. See all releases below."
      : "无法加载下载列表，请查看下方的历史版本。";
  });
