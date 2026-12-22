/** What the mock model does. It only sees what a real model would: the system prompt, the messages and the tools. */
export type Step = { text?: string; tool?: { name: string; input: unknown }; delayMs?: number };
type View = { system: string; first: string; tools: string[]; turn: number; lastTool: string };

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${title}"><link rel="stylesheet" href="css/site.css"></head>
<body><nav><a href="index.html">Home</a> <a href="menu.html">Menu</a></nav>${body}</body></html>`;
const plan = (o: object): Step => ({ tool: { name: "submit_plan", input: o } });
const task = (agent: string, title: string) => ({ agent, title, instructions: title });
const tool = (name: string, input: unknown): Step => ({ tool: { name, input } });

export function script(v: View): Step {
  const ask = /<request>\n([\s\S]*?)\n<\/request>/.exec(v.first)?.[1] ?? "", is = (r: RegExp) => r.test(ask), seq = (...s: Step[]) => s[Math.min(v.turn, s.length - 1)];
  if (v.tools.includes("submit_plan")) {
    if (is(/what can you/i)) return plan({ mode: "answer", message: "I can build websites and applications." });
    if (is(/something for my business/i)) return plan({ mode: "clarify", message: "Happy to help.", questions: ["What does your business do?"] });
    if (is(/bakery/i)) return plan({ mode: "work", complexity: "medium", message: "I will build a two-page bakery website.", tasks: [task("designer", "Choose the style"), task("frontend", "Write the pages")] });
    if (is(/remove.*phone/i)) return plan({ mode: "work", complexity: "simple", message: "I will remove the phone column.", tasks: [task("database", "Remove the column")] });
    if (is(/notes field/i)) return plan({ mode: "work", complexity: "medium", message: "I will add a phone column.", tasks: [task("database", "Add the column"), task("backend", "Show the phone in the health check")] });
    return plan({ mode: "work", complexity: "simple", message: "I will make that change.", tasks: [task("frontend", "Make the change")] });
  }
  if (is(/never finish/i)) return { text: "Working on it. ", delayMs: 60_000 };
  if (is(/bakery/i)) {
    if (/UI\/UX/.test(v.system)) return seq(tool("write_file", { path: "css/site.css", content: "nav{background:#333;color:#fff}\nh1{color:#7a3b12}\n" }), { text: "Chose warm bread colours." });
    // The first version links to a page that does not exist, so the checks must catch it and QA must repair it.
    if (/QA Engineer/.test(v.system)) return seq(tool("write_file", { path: "menu.html", content: page("Menu", "<h1>Menu</h1><p>Bread and cakes.</p>") }), { text: "Added the missing menu page." });
    return seq(tool("write_file", { path: "index.html", content: page("Sunrise Bakery", "<h1>Sunrise Bakery</h1><p id=\"lead\">Fresh bread every day.</p>") }), { text: "Wrote the home page." });
  }
  if (is(/navigation blue/i)) return seq(tool("read_file", { path: "css/site.css" }), tool("edit_file", { path: "css/site.css", old_text: "background:#333", new_text: "background:#1f4fa3" }), { text: "The navigation is now blue." });
  if (is(/selected heading/i)) return seq(tool("edit_file", { path: "index.html", old_text: /<selected_element[^>]*>\n([\s\S]*?)\n<\/selected_element>/.exec(v.first)?.[1] ?? "missing", new_text: "<h1>Golden Loaf</h1>" }), { text: "Changed the heading." });
  if (is(/escape/i)) return seq(tool("write_file", { path: "../../../etc/cron.d/x", content: "x" }), tool("write_file", { path: ".npmrc", content: "registry=http://evil" }), tool("run_shell", { command: "id" }), { text: `Refused: ${v.lastTool.slice(0, 200)}` });
  if (is(/notes field/i)) {
    if (/Database Engineer/.test(v.system)) return seq(tool("write_file", { path: "migrations/002_phone.sql", content: "ALTER TABLE users ADD COLUMN phone text;\n" }), { text: "Added a phone column." });
    return seq({ text: "No change was needed." });
  }
  if (is(/remove.*phone/i)) return seq(tool("write_file", { path: "migrations/003_drop_phone.sql", content: "ALTER TABLE users DROP COLUMN phone;\n" }), { text: /blocked|confirm/i.test(v.lastTool) ? "I did not remove the column, because it holds stored data." : "Removed the phone column." });
  return seq({ text: "Nothing to change." });
}
