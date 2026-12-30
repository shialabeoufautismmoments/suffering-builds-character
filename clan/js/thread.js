import { esc, icon, lines, loadJson } from "./ui.js";

const tweetId = url => url.match(/status(?:es)?\/(\d+)/)?.[1] || null;
const plainLink = (url, index, count) => `<a class="tweet-link" href="${esc(url)}" target="_blank" rel="noopener">${icon("chat")}<span>Tweet ${index + 1} of ${count}. Read it on Twitter</span></a>`;

async function renderThread() {
  const slug = new URLSearchParams(window.location.search).get("slug");
  const container = document.getElementById("thread-content");
  const heading = document.querySelector("[data-page-heading]");
  const { site } = await window.__siteDataPromise;
  if (isPageDisabled(site, "threads")) {
    renderPageUnavailable(container);
    return;
  }
  const missing = message => { container.innerHTML = `<p>${message} <a href="threads.html">Back to the threads</a></p>`; };
  let thread;
  try {
    const { threads } = await loadJson("threads");
    thread = threads.find(item => item.slug === slug);
  } catch (error) {
    missing("Couldn’t load this thread right now.");
    console.error(error);
    return;
  }
  if (!thread || thread.enabled === false) {
    heading.textContent = "Thread not found";
    missing("That thread doesn’t exist.");
    document.title = "Thread Not Found — Suffering Builds Character";
    return;
  }

  setMetaTags({ title: `${thread.title} — Suffering Builds Character` });
  heading.textContent = thread.title;
  const urls = lines(thread.tweetUrls);
  if (!urls.length) {
    container.innerHTML = "<p>No tweets added to this thread yet.</p>";
    return;
  }

  // Each tweet starts as a plain link, so the thread can still be read if Twitter's script is blocked.
  container.innerHTML = "";
  const tweets = urls.map((url, index) => {
    const wrapper = document.createElement("div");
    wrapper.className = "tweet";
    const link = plainLink(url, index, urls.length);
    wrapper.innerHTML = link;
    container.append(wrapper);
    return { link, wrapper, id: tweetId(url) };
  });
  window.twttr.ready(twttr => {
    for (const { link, wrapper, id } of tweets) {
      if (!id) continue;
      wrapper.innerHTML = "";
      twttr.widgets.createTweet(id, wrapper, { theme: "light" })
        .then(tweet => { if (!tweet) wrapper.innerHTML = link; })
        .catch(() => { wrapper.innerHTML = link; });
    }
  });
}

document.addEventListener("DOMContentLoaded", renderThread);
