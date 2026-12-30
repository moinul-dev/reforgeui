// Reforge Anything — GitHub publish (Pro).
// The user's GitHub token is used ONLY in their browser tab
// (sessionStorage) and sent directly to api.github.com. It is never
// sent to the Reforge Anything server and never stored by us.
(function (global) {
  "use strict";

  function slugify(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "").slice(0, 60) || "reforged-site";
  }

  function documentHtml(title, bodyHtml) {
    const safeTitle = String(title || "Reforged Creation")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"UTF-8\">\n"
      + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
      + "<title>" + safeTitle + "</title>\n"
      + "<link rel=\"stylesheet\" href=\"style.css\">\n</head>\n<body>\n"
      + String(bodyHtml || "") + "\n<script src=\"app.js\"></script>\n</body>\n</html>";
  }

  /**
   * Files for ZIP / GitHub publish from a build result.
   * Multi-page results keep every page; single builds split into
   * index.html + style.css + app.js.
   */
  function buildProjectFiles(result) {
    const r = result || {};
    const files = [];
    if (Array.isArray(r.pages) && r.pages.length) {
      for (const page of r.pages) {
        files.push({ path: page.path, content: page.document_html || documentHtml(page.title, page.html) });
      }
    } else {
      files.push({ path: "index.html", content: documentHtml(r.title, r.html) });
    }
    files.push({ path: "style.css", content: String(r.css || "") || "/* Reforge Anything */\n" });
    files.push({ path: "app.js", content: String(r.js || "") || "// Reforge Anything\n" });
    files.push({
      path: "README.md",
      content: "# " + (r.title || "Reforged Creation") + "\n\n"
        + (r.summary || "An original creation built with Reforge Anything.") + "\n\n"
        + "Open `index.html` in a browser, or serve this folder with any static host.\n"
        + "Built with [Reforge Anything](https://reforgeui.moinulstudio.xyz).\n",
    });
    return files;
  }

  function toBase64Utf8(text) {
    const bytes = new TextEncoder().encode(String(text));
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /**
   * Create a public repo in the token owner's account and upload files.
   * fetchImpl is injectable for tests. Never overwrites an existing repo.
   * Returns { repoUrl, owner, repo, pagesUrl, pagesNote }.
   */
  async function publishToGitHub({ token, repoName, files, description, fetchImpl }) {
    const doFetch = fetchImpl || global.fetch.bind(global);
    if (!token) throw new Error("Paste your GitHub token first (it stays in this tab only).");
    const repo = slugify(repoName);
    if (!Array.isArray(files) || !files.length) throw new Error("Nothing to publish yet — build something first.");
    const headers = {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    };
    const api = async (method, path, body) => {
      const res = await doFetch("https://api.github.com" + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, ok: res.ok, data };
    };

    const me = await api("GET", "/user");
    if (!me.ok) {
      throw new Error(me.status === 401
        ? "GitHub rejected that token. Check it has not expired and try again."
        : "Could not reach GitHub (HTTP " + me.status + ").");
    }
    const owner = me.data.login;

    const created = await api("POST", "/user/repos", {
      name: repo,
      description: String(description || "Built with Reforge Anything").slice(0, 200),
      private: false,
      auto_init: false,
    });
    if (!created.ok) {
      if (created.status === 422) {
        throw new Error("A repository named “" + repo + "” already exists in your account. "
          + "Pick a different name — we never overwrite your existing repos.");
      }
      throw new Error("GitHub could not create the repository (HTTP " + created.status + "): "
        + (created.data.message || "unknown error")
        + ". Your token needs permission to create repositories and write contents.");
    }

    for (const file of files) {
      const put = await api("PUT",
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo)
        + "/contents/" + file.path.split("/").map(encodeURIComponent).join("/"),
        { message: "Add " + file.path + " (Reforge Anything)", content: toBase64Utf8(file.content) });
      if (!put.ok) {
        throw new Error("Repository created, but uploading " + file.path + " failed (HTTP "
          + put.status + "): " + (put.data.message || "unknown error")
          + ". You can upload the ZIP contents manually at " + created.data.html_url);
      }
    }

    // Best effort: enable GitHub Pages from the main branch root.
    let pagesUrl = null;
    let pagesNote = "";
    const pages = await api("POST",
      "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/pages",
      { source: { branch: created.data.default_branch || "main", path: "/" } });
    if (pages.ok && pages.data.html_url) {
      pagesUrl = pages.data.html_url;
      pagesNote = "GitHub Pages is enabled — the site usually appears within a minute or two.";
    } else {
      pagesNote = "Files are published. GitHub Pages could not be enabled automatically (HTTP "
        + pages.status + ") — enable it in the repo under Settings → Pages → Deploy from branch.";
    }
    return { repoUrl: created.data.html_url, owner, repo, pagesUrl, pagesNote };
  }

  const api = { slugify, buildProjectFiles, publishToGitHub, toBase64Utf8 };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ReforgeGitHub = api;
})(typeof window !== "undefined" ? window : globalThis);
