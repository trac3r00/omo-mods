const PAGE_CSS = `
:root{
  --canvas:#141413;--surface-1:#1b1b19;--surface-2:#232321;--surface-3:#30302e;--line:#30302e;--line-soft:#262624;
  --ink:#faf9f5;--ink-2:#b0aea5;--ink-3:#9a988f;--accent:#c96442;--accent-ink:#d97757;--accent-fill:#ae5334;--accent-fill-hover:#b35737;--accent-press:#a54e31;
  --bad:#e27d72;--focus:#3898ec;--wash-1:rgba(250,249,245,.04);--wash-2:rgba(250,249,245,.07);--wash-3:rgba(250,249,245,.11);
  --font-sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;
  --font-serif:"Iowan Old Style",Charter,"Source Serif Pro",Georgia,serif;
  --font-mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --t-title:500 20px/1.25 var(--font-serif);--t-heading:600 16px/1.35 var(--font-sans);--t-prose:400 16px/1.6 var(--font-sans);
  --t-body:400 15px/1.5 var(--font-sans);--t-caption:400 13px/1.4 var(--font-sans);--t-label:600 12px/1.3 var(--font-sans);--t-code:400 13.5px/1.5 var(--font-mono);
  --s-1:4px;--s-2:8px;--s-3:12px;--s-4:16px;--s-5:20px;--s-6:24px;--s-8:32px;--hit:44px;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-xl:24px;
  --ring:0 0 0 1px var(--line);--focus-ring:0 0 0 2px var(--focus)
}
*{box-sizing:border-box}
html,body{height:100%;margin:0;background:var(--canvas);color:var(--ink);font:var(--t-body);-webkit-font-smoothing:antialiased}
body{height:100dvh;overflow:hidden}
button,textarea{font:inherit}
button:focus-visible,textarea:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.shell{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr)}
.topbar{display:flex;align-items:center;gap:var(--s-4);padding:var(--s-3) var(--s-5);box-shadow:0 1px 0 var(--line-soft);min-width:0}
.heading{min-width:0;display:grid;gap:var(--s-1)}
.eyebrow{font:var(--t-label);color:var(--ink-3);letter-spacing:.02em}
h1{font:var(--t-title);margin:0;overflow-wrap:anywhere}
.file{font:var(--t-caption);color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spacer{flex:1}
.actions{display:flex;align-items:center;justify-content:flex-end;gap:var(--s-3);flex-wrap:wrap}
.status{font:var(--t-caption);color:var(--ink-2)}
.status.bad{color:var(--bad)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:var(--hit);padding:0 var(--s-4);border:0;border-radius:var(--r-md);background:var(--surface-3);box-shadow:var(--ring);color:var(--ink);font:var(--t-body);font-weight:500;cursor:pointer;transition:background-color 120ms ease,transform 120ms ease,opacity 120ms ease}
.btn:hover{background-image:linear-gradient(var(--wash-1),var(--wash-1))}
.btn:active{transform:scale(.98);background-image:linear-gradient(var(--wash-3),var(--wash-3))}
.btn.primary{background:var(--accent-fill);box-shadow:none}
.btn.primary:hover{background:var(--accent-fill-hover)}
.btn.primary:active{background:var(--accent-press)}
.btn:disabled{opacity:.45;cursor:default;transform:none}
.layout{min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,360px)}
.document-pane{min-width:0;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr)}
.document-tools{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);padding:var(--s-2) var(--s-5);box-shadow:0 1px 0 var(--line-soft);color:var(--ink-2);font:var(--t-caption)}
.document-tools span:first-child{min-width:0;overflow-wrap:anywhere}
iframe{width:100%;height:100%;min-height:0;border:0;background:var(--canvas)}
.comment-pane{min-width:0;min-height:0;display:flex;flex-direction:column;gap:var(--s-4);overflow:auto;padding:var(--s-5);background:var(--surface-1);box-shadow:-1px 0 0 var(--line-soft)}
.comment-pane h2{font:var(--t-heading);margin:0}
.hint{margin:0;color:var(--ink-2);font:var(--t-caption)}
.selection{margin:0;padding:var(--s-3);border-radius:var(--r-md);background:var(--surface-2);box-shadow:var(--ring);color:var(--ink);font:var(--t-prose);white-space:pre-wrap;overflow-wrap:anywhere;max-height:9rem;overflow:auto}
.composer{display:grid;gap:var(--s-2)}
.composer label{font:var(--t-label);color:var(--ink-2)}
textarea{width:100%;min-height:6.5rem;padding:var(--s-3);resize:vertical;border:0;border-radius:var(--r-md);background:var(--surface-2);box-shadow:var(--ring);color:var(--ink);font:var(--t-body);font-size:16px}
textarea::placeholder{color:var(--ink-3)}
.comment-list{list-style:none;margin:0;padding:0;display:grid;gap:var(--s-3)}
.comment{min-width:0;padding:var(--s-3);display:grid;gap:var(--s-2);background:var(--surface-2);border-radius:var(--r-md)}
.comment blockquote,.comment p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.comment blockquote{padding-inline-start:var(--s-3);box-shadow:inset 2px 0 var(--line);color:var(--ink-2);font:var(--t-caption)}
.comment p{font:var(--t-body)}
.remove{justify-self:start;min-height:var(--hit);padding:0 var(--s-2);border:0;border-radius:var(--r-sm);background:transparent;color:var(--ink-3);font:var(--t-caption);cursor:pointer}
.remove:hover{background:var(--wash-1);color:var(--ink)}
.empty{padding:var(--s-4) 0;color:var(--ink-3);font:var(--t-caption)}
@media(max-width:767px){
  .topbar{gap:var(--s-2);padding:var(--s-2) var(--s-3);align-items:flex-start}
  .actions{gap:var(--s-2)}
  .status{max-width:8rem;text-align:right}
  .layout{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) minmax(12rem,36dvh)}
  .document-tools{padding:var(--s-2) var(--s-3)}
  .comment-pane{padding:var(--s-3);box-shadow:0 -1px 0 var(--line-soft)}
}
@media(prefers-reduced-motion:reduce){.btn{transition:none}}
`;

const DOCUMENT_CSS = `
:root{color-scheme:dark;--paper:#141413;--ink:#faf9f5;--soft:#b0aea5;--surface:#1b1b19;--line:#30302e;--accent:#d97757;--font-sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;color:var(--ink);background:var(--paper)}
*{box-sizing:border-box}
body{margin:0;padding:clamp(16px,4vw,40px);background:var(--paper);color:var(--ink);font:16px/1.65 var(--font-sans);overflow-wrap:anywhere}
main{max-width:76ch;margin:0 auto}
main>:first-child{margin-top:0}main>:last-child{margin-bottom:0}
h1,h2,h3,h4{font-family:"Iowan Old Style",Charter,Georgia,serif;font-weight:500;line-height:1.25}
p,ul,ol,blockquote,pre,table{margin-block:1em}
a{color:var(--accent);text-underline-offset:2px}
code,kbd,pre{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
code{padding:1px 4px;background:var(--surface);border-radius:4px}
pre{max-width:100%;padding:12px;overflow:auto;background:var(--surface);border-radius:8px;white-space:pre}
pre code{padding:0;background:transparent}
blockquote{margin-inline:0;padding-inline:16px;color:var(--soft);box-shadow:inset 2px 0 var(--line)}
img,video{max-width:100%;height:auto}
table{border-collapse:collapse;max-width:100%;display:block;overflow:auto}
th,td{text-align:start;padding:8px;box-shadow:inset 0 -1px var(--line);vertical-align:top}
::selection{background:rgba(201,100,66,.35);color:var(--ink)}
`;

const PAGE_SCRIPT = `(() => {
  const status = document.getElementById("status");
  const title = document.getElementById("title");
  const filename = document.getElementById("filename");
  const frame = document.getElementById("document");
  const kind = document.getElementById("kind");
  const hint = document.getElementById("selection-hint");
  const quote = document.getElementById("selection");
  const commentInput = document.getElementById("comment");
  const addButton = document.getElementById("add-comment");
  const commentForm = document.getElementById("comment-form");
  const commentList = document.getElementById("comments");
  const sendButton = document.getElementById("send");
  const token = new URLSearchParams(location.hash.slice(1)).get("t") || sessionStorage.getItem("omo-review-token") || "";
  if (token) sessionStorage.setItem("omo-review-token", token);
  history.replaceState(null, "", location.pathname);
  const comments = [];
  let selected = "";
  let sending = false;
  let delivered = false;
  let attempted = false;

  function showStatus(message, bad) {
    status.textContent = message;
    status.classList.toggle("bad", bad);
  }

  async function request(path, body) {
    const options = { headers: { "x-review-token": token }, cache: "no-store" };
    if (body !== undefined) {
      options.method = "POST";
      options.headers["content-type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    let payload = {};
    try { payload = await response.json(); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (!response.ok) throw new Error(payload.error || "The review request failed.");
    return payload;
  }

  function frameHtml(documentData) {
    const policy = "<meta http-equiv=\\"Content-Security-Policy\\" content=\\"default-src 'none'; script-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; img-src data:; media-src data:; font-src 'none'; style-src 'unsafe-inline'\\">";
    const styles = "<style>" + ${JSON.stringify(DOCUMENT_CSS)} + "</style>";
    if (documentData.kind === "markdown") {
      return "<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\">" + policy + styles + "</head><body><main>" + documentData.rendered + "</main></body></html>";
    }
    const source = documentData.rendered;
    const head = /<head\\b[^>]*>/i;
    if (head.test(source)) return source.replace(head, (tag) => tag + policy + styles);
    const html = /<html\\b[^>]*>/i;
    if (html.test(source)) return source.replace(html, (tag) => tag + "<head><meta charset=\\"utf-8\\">" + policy + styles + "</head>");
    return "<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\">" + policy + styles + "</head><body><main>" + source + "</main></body></html>";
  }

  function renderComments() {
    commentList.replaceChildren();
    comments.forEach((item, index) => {
      const row = document.createElement("li");
      row.className = "comment";
      const selectedText = document.createElement("blockquote");
      selectedText.textContent = item.quote;
      const text = document.createElement("p");
      text.textContent = item.comment;
      const remove = document.createElement("button");
      remove.className = "remove";
      remove.type = "button";
      remove.textContent = "Remove comment";
      remove.disabled = delivered;
      remove.addEventListener("click", () => {
        comments.splice(index, 1);
        renderComments();
      });
      row.append(selectedText, text, remove);
      commentList.append(row);
    });
    if (comments.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = "Comments you add will appear here.";
      commentList.append(empty);
    }
    sendButton.disabled = comments.length === 0 || sending || attempted;
    sendButton.textContent = delivered ? "Sent to OmO" : attempted ? "Send attempted" : sending ? "Sending…" : "Send review";
  }

  function readSelection() {
    const selection = frame.contentDocument && frame.contentDocument.getSelection();
    selected = selection ? selection.toString() : "";
    quote.hidden = selected.length === 0;
    quote.textContent = selected;
    hint.textContent = selected.length ? "Exact selected text" : "Select text in the document to anchor a comment.";
    addButton.disabled = !selected.trim() || !commentInput.value.trim() || delivered;
  }

  commentInput.addEventListener("input", () => {
    addButton.disabled = !selected.trim() || !commentInput.value.trim() || delivered;
  });
  commentForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const comment = commentInput.value;
    if (!selected.trim() || !comment.trim() || delivered) return;
    comments.push({ quote: selected, comment });
    commentInput.value = "";
    selected = "";
    quote.textContent = "";
    quote.hidden = true;
    hint.textContent = "Select more text to add another comment.";
    const selection = frame.contentDocument && frame.contentDocument.getSelection();
    selection && selection.removeAllRanges();
    addButton.disabled = true;
    renderComments();
  });

  sendButton.addEventListener("click", async () => {
    if (sending || delivered || comments.length === 0) return;
    sending = true;
    attempted = true;
    renderComments();
    showStatus("Sending one comment batch to the originating session.", false);
    try {
      await request("/api/send", { comments });
      delivered = true;
      showStatus("Review comments were sent once to the originating session.", false);
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "The review could not be sent.", true);
    } finally {
      sending = false;
      renderComments();
    }
  });

  frame.addEventListener("load", () => {
    const preview = frame.contentDocument;
    if (!preview) {
      showStatus("The document preview is unavailable.", true);
      return;
    }
    preview.addEventListener("mouseup", readSelection);
    preview.addEventListener("keyup", readSelection);
    preview.addEventListener("selectionchange", readSelection);
  });

  async function load() {
    if (!token) throw new Error("This review link has no access token. Run /review again.");
    const data = await request("/api/document");
    title.textContent = "Review document";
    filename.textContent = data.path;
    document.title = data.path + " — OmO review";
    kind.textContent = data.kind === "markdown" ? "Markdown" : "HTML";
    frame.srcdoc = frameHtml(data);
    renderComments();
    showStatus("Select exact text, add comments, then send the batch.", false);
  }

  load().catch((error) => {
    showStatus(error instanceof Error ? error.message : "The review could not be loaded.", true);
    sendButton.disabled = true;
  });
})();`;

export function renderReviewPage(nonce: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>Document review</title>
<style nonce="${nonce}">${PAGE_CSS}</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="heading">
      <span class="eyebrow">OmO / Document review</span>
      <h1 id="title">Opening review…</h1>
      <span class="file" id="filename"></span>
    </div>
    <div class="spacer"></div>
    <div class="actions">
      <span class="status" id="status" role="status" aria-live="polite">Loading document</span>
      <button class="btn primary" type="button" id="send" disabled>Send review</button>
    </div>
  </header>
  <main class="layout">
    <section class="document-pane" aria-label="Document">
      <div class="document-tools"><span>Select text to anchor each comment.</span><span id="kind"></span></div>
      <iframe id="document" title="Review document" sandbox="allow-same-origin"></iframe>
    </section>
    <aside class="comment-pane" aria-labelledby="comments-heading">
      <h2 id="comments-heading">Comments</h2>
      <p class="hint" id="selection-hint">Select text in the document to anchor a comment.</p>
      <blockquote class="selection" id="selection" hidden></blockquote>
      <form class="composer" id="comment-form">
        <label for="comment">Comment on the selection</label>
        <textarea id="comment" placeholder="Add a specific note…" autocomplete="off"></textarea>
        <button class="btn" type="submit" id="add-comment" disabled>Add comment</button>
      </form>
      <ol class="comment-list" id="comments" aria-label="Review comments" aria-live="polite"></ol>
    </aside>
  </main>
</div>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>
</body>
</html>`;
}
