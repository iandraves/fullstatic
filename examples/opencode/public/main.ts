import { terminal } from "fullstatic/terminal";

const view = terminal(document.querySelector<HTMLElement>("#terminal")!, "/api/terminal");
const form = document.querySelector<HTMLFormElement>("#form")!, note = document.querySelector("#note")!;
const key = document.querySelector<HTMLInputElement>("#key")!;

form.onsubmit = async (event) => {
  event.preventDefault();
  await fetch("/api/key", { method: "POST", body: key.value });
  key.value = "";
  note.textContent = "The key is in use until this tab closes.";
  view.focus();
};
