// TypeScript in public/ is compiled to .js next to it.
import { listen } from "fullstatic/client";

interface Note { id: number; text: string }
const list = document.querySelector("ul")!, form = document.querySelector("form")!;

function add(note: Note, where: InsertPosition) {
  const li = document.createElement("li");
  li.textContent = note.text;
  list.insertAdjacentElement(where, li);
}

form.onsubmit = async (event) => {
  event.preventDefault();
  const text = new FormData(form).get("text");
  form.reset();
  await fetch("/api/notes", { method: "POST", body: JSON.stringify({ text }) });
};

for (const note of (await (await fetch("/api/notes")).json()) as Note[]) add(note, "beforeend");
listen("/api/events", { note: (note: Note) => add(note, "afterbegin") });

const { kernel } = await (await fetch("/api/linux")).json();
document.getElementById("kernel")!.textContent = kernel;
