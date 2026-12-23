// Shows one page of the docs at a time. The address says which: #page, or #page#section.
const every = (selector) => document.querySelectorAll(selector);
const pick = document.querySelector(".pick select");

function show() {
  const [name, id] = location.hash.slice(1).split("#");
  const page = document.getElementById(`page-${name}`) ?? document.getElementById("page-getting-started");
  const now = page.id.slice("page-".length);
  for (const article of every("article")) article.hidden = article !== page;
  for (const link of every(".side > a")) {
    if (link.hash === `#${now}`) link.ariaCurrent = "page";
    else link.ariaCurrent = null;
  }
  for (const list of every(".side ul")) list.hidden = list.dataset.of !== now;
  pick.value = now;
  document.title = `${page.querySelector("h1").textContent}, fullstatic docs`;
  const section = id && document.getElementById(`${now}--${decodeURIComponent(id)}`);
  if (section) section.scrollIntoView();
  else scrollTo(0, 0);
}
pick.onchange = () => { location.hash = pick.value; };
addEventListener("hashchange", show);
show();

document.addEventListener("click", async ({ target }) => {
  const button = target.closest(".copy, [data-copy]");
  if (!button) return;
  const label = button.textContent, { copy } = button.dataset;
  try {
    await navigator.clipboard.writeText(copy ? await (await fetch(copy)).text() : button.parentNode.querySelector("pre").textContent);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select and copy";
  }
  setTimeout(() => { button.textContent = label; }, 1600);
});
