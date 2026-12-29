(() => {
  const SAFE_MARKDOWN_TAGS = [
    "p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
    "strong", "em", "code", "pre", "blockquote", "table", "thead", "tbody",
    "tr", "th", "td", "a", "hr",
  ];

  window.bodhiSanitizeHtml = (html) => {
    if (!window.DOMPurify?.sanitize) {
      throw new Error("Secure content rendering is unavailable. Reload Bodhi and try again.");
    }
    return window.DOMPurify.sanitize(String(html || ""), {
      ALLOWED_TAGS: SAFE_MARKDOWN_TAGS,
      ALLOWED_ATTR: ["href", "title", "class"],
      ALLOW_DATA_ATTR: false,
    });
  };

  window.bodhiRenderMarkdown = (markdown) => {
    const source = String(markdown || "");
    const html = window.marked?.parse
      ? window.marked.parse(source, { gfm: true, breaks: true })
      : source.replace(/[&<>"']/g, (char) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      })[char]).replace(/\n/g, "<br>");
    return window.bodhiSanitizeHtml(html);
  };

  window.bodhiFetchFile = async (url) => {
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin || !target.pathname.startsWith("/api/")) {
      throw new Error("Only Bodhi files can be opened here.");
    }
    const response = await fetch(target.href);
    if (!response.ok) throw new Error("Could not retrieve this file.");
    return URL.createObjectURL(await response.blob());
  };

  window.bodhiDownloadFile = async (url, filename) => {
    const objectUrl = await window.bodhiFetchFile(url);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename || "bodhi-download";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };
})();
