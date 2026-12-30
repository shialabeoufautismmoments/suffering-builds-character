// The policies are written once, in the standard pages. This look shows that same text, so the two can't disagree.
const article = document.querySelector("[data-policy]");
const body = article.querySelector(".prose");

try {
  const response = await fetch(article.dataset.policy);
  if (!response.ok) throw new Error("Could not load " + article.dataset.policy);
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  const text = page.querySelector(".legal-content");
  for (const old of text.querySelectorAll("h3")) {
    const heading = document.createElement("h2");
    heading.append(...old.childNodes);
    old.replaceWith(heading);
  }
  article.querySelector(".box-title").textContent = page.querySelector(".page-intro").textContent;
  body.replaceChildren(...text.childNodes);
} catch (error) {
  console.error(error);
  body.innerHTML = `<p>This page didn’t load. Refresh to try again, or <a href="${article.dataset.policy}?look=standard">open it in the standard look</a>.</p>`;
}
