/**
 * @file sample-tasks-pages.mjs
 * @description Fills a fresh Drift server with tasks and pages through the record API: Sam as a second member, ~14 task lists in folders with ~180 tasks, ~60 pages in nested trees, a week of journal entries.
 * Not created (no API for it): photos in pages. Tag colours are derived from the tag name by the app, so none are stored.
 * Used by: scripts/sample-tasks-pages.sh (node sample-tasks-pages.mjs <base url>).
 */
const base = process.argv[2] ?? "http://127.0.0.1:8180";
const PASSWORD = "drift-sample";

// A small deterministic random generator so every seed run makes the same workspace.
let seedState = 20261210;
const rand = () => ((seedState = (seedState * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;
const uid = () => Array.from({ length: 15 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(rand() * 36)]).join("");

async function call(method, path, token, body) {
  const response = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}
const signIn = async (email) => (await call("POST", "/api/collections/users/auth-with-password", "", { identity: email, password: PASSWORD }));

const demo = await signIn("demo@drift.example");
const token = demo.token;
const workspace = demo.record.defaultWorkspace;
await call("PATCH", `/api/collections/workspaces/records/${workspace}`, token, { name: "Home and work" }).catch(() => undefined);

// Sam: a second member of the same workspace.
let sam;
try {
  await call("POST", "/api/collections/users/records", "", { email: "sam@drift.example", password: PASSWORD, passwordConfirm: PASSWORD, name: "Sam" });
} catch (error) {
  if (!String(error).includes("400")) throw error;
}
sam = await signIn("sam@drift.example");
await call("POST", "/api/collections/workspace_members/records", token, { user: sam.record.id, workspace, role: "member" }).catch(() => undefined);

const items = (filter) => call("GET", `/api/collections/items/records?perPage=200&fields=id,name,system&filter=${encodeURIComponent(`workspace='${workspace}' && ${filter}`)}`, token).then((r) => r.items);
const createItem = (data) => call("POST", "/api/collections/items/records", token, { workspace, ...data }).then((r) => r.id);
const tasksFolder = (await items("system='tasks'"))[0].id;
const pagesFolder = (await items("system='pages'"))[0].id;
const journalFolder = (await items("system='journal'"))[0].id;
const inbox = (await items("system='inbox'"))[0].id;

// ---------- dates ----------
const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const weekdayOf = (offset) => new Date(Date.now() + offset * 86400000).getDay();

// ---------- task lists ----------
const folders = {};
for (const name of ["Work", "Home"]) folders[name] = await createItem({ parent: tasksFolder, name, type: "folder" });
const section = (name, order) => ({ id: uid().slice(0, 8), name, order });
const listDefs = [
  { name: "Website relaunch", folder: "Work", sections: ["Design", "Build", "Launch"], color: "Blue", titles: ["Review the new homepage mockups", "Export icons as SVG", "Write the pricing page copy", "Fix the contact form validation", "Set up redirects from the old URLs", "Check the page speed on mobile", "Add alt text to every image", "Translate the footer into Dutch", "Test the checkout in Safari", "Update the sitemap", "Ask legal about the cookie banner", "Schedule the launch announcement", "Archive the old blog posts"] },
  { name: "Q1 roadmap", folder: "Work", sections: ["Discovery", "Delivery"], color: "Purple", titles: ["Interview five customers about onboarding", "Draft the problem statement for search", "Size the offline sync project", "Prepare the roadmap review deck", "Collect feedback from support", "Write the one-pager for the mobile app", "Compare vendors for analytics", "Align with design on the Q1 themes", "Review the metrics dashboard", "Decide what to cut from the plan"] },
  { name: "Customer feedback", folder: "Work", sections: [], color: "Orange", titles: ["Tag last week's survey answers", "Reply to the Acme feature request", "Summarise the top ten complaints", "Call Jelle about the export bug", "Add the new quotes to the wiki", "Close the loop on ticket 4821", "Share the NPS results"] },
  { name: "1:1s and team", folder: "Work", sections: [], color: "Green", titles: ["Prepare the 1:1 with Mila", "Write Lena's review", "Plan the team offsite", "Send the sprint notes", "Book a room for the retro", "Thank Pieter for the demo", "Collect questions for the all-hands"] },
  { name: "Hiring", folder: "Work", sections: ["Open roles", "Interviews", "Offers"], color: "Red", titles: ["Post the designer role", "Screen the three new CVs", "Send the case study to Nina", "Debrief the Thursday interview", "Check references for Kim", "Update the job ad with the salary range", "Schedule the second round", "Write the offer letter"] },
  { name: "Admin and finance", folder: "Work", sections: [], color: "Teal", titles: ["Submit the expense report", "Renew the design tool licences", "Approve the October invoices", "Update the travel policy", "File the quarterly VAT return", "Order business cards", "Reset the shared drive permissions"] },
  { name: "Groceries", folder: "Home", sections: ["Produce", "Dairy and eggs", "Pantry"], color: "Green", titles: ["Bananas", "Oat milk", "Spinach", "Eggs (12)", "Pasta", "Tomatoes", "Greek yoghurt", "Rice", "Coffee beans", "Lemons", "Olive oil", "Cheddar", "Carrots", "Bread", "Peanut butter", "Toothpaste", "Dishwasher tablets", "Apples", "Butter", "Tinned tomatoes"] },
  { name: "Household", folder: "Home", sections: [], color: "Orange", titles: ["Bins out", "Change the vacuum bag", "Call the plumber about the tap", "Clean the oven", "Water the plants", "Fix the bathroom shelf", "Order a new doormat", "Wash the curtains", "Sort the cupboard under the stairs", "Replace the smoke alarm battery", "Defrost the freezer"] },
  { name: "Kids and school", folder: "Home", sections: [], color: "Yellow", titles: ["Sign the trip permission slip", "Pack swimming kit for Wednesday", "Book the dentist for Fenna", "Buy a birthday present for Tess's party", "Return the library books", "Parent evening on Thursday", "Order the school photos", "Make a costume for book week", "Reply to the class WhatsApp", "Pay the school lunch money"] },
  { name: "Holiday planning", folder: "Home", sections: [], color: "Blue", titles: ["Book the ferry", "Renew Sam's passport", "Find a cottage near the coast", "Make a packing list", "Buy travel insurance", "Download offline maps", "Ask the neighbours to feed the cat", "Exchange some euros"] },
  { name: "Garden", folder: "Home", sections: [], color: "Green", titles: ["Prune the roses", "Buy compost", "Plant the tulip bulbs", "Fix the fence panel", "Clean the gutters", "Repot the herbs"] },
  { name: "Gifts and birthdays", folder: "Home", sections: [], color: "Pink", titles: ["Mum's birthday present", "Card for Oma", "Wrap the gift for Tess", "Order flowers for Saturday", "Plan Sam's surprise"] },
  { name: "Side project", folder: "", sections: ["Ideas", "Doing"], color: "Purple", titles: ["Sketch the landing page", "Pick a name", "Register the domain", "Write the first post", "Set up analytics", "Try the new framework", "Draft the newsletter"] },
  { name: "Reading list", folder: "", sections: [], color: "Teal", titles: ["Finish 'The Overstory'", "Order 'Four Thousand Weeks'", "Read the sync paper Jelle sent", "Pick next book club book", "Return 'Braiding Sweetgrass'"] },
];
const tagPool = ["deep-work", "meeting", "waiting", "email", "finance", "errand", "kids", "urgent", "ideas", "phone", "someday", "review"];
const notes = ["Check the latest version in the shared folder before starting.", "Sam knows more about this; ask first.", "Do this before 15:00, the shop closes early on Fridays.", "See the wiki page for the background and the decision we made.", "Waiting on a reply: nudge on Monday if nothing comes.", "Keep it short, one screen at most."];
const longTitle = "Prepare the quarterly review of the whole onboarding funnel including the survey results from September, the support tickets that mention the importer, and the churn numbers per plan, and send it to everyone on the leadership team before Friday noon";

const listIds = {};
for (const def of listDefs) {
  const sections = def.sections.map(section);
  const sectionIds = sections.map((s) => s.id);
  sections.forEach((s, i) => (s.order = i));
  const id = await createItem({ parent: def.folder ? folders[def.folder] : tasksFolder, name: `${def.name}.dtasks`, type: "tasks", color: def.color, doc: { sections, viewSettings: {} } });
  listIds[def.name] = { id, def, sectionIds };
}

// Offsets: overdue (-9..-1), today (0), this week (1..6), later (8..40), none.
const planFor = (def) => {
  const r = rand();
  if (def.name === "Groceries") return r < 0.15 ? 0 : null;
  if (r < 0.1) return -1 - Math.floor(rand() * 8);
  if (r < 0.2) return 0;
  if (r < 0.5) return 1 + Math.floor(rand() * 6);
  if (r < 0.7) return 8 + Math.floor(rand() * 32);
  return null;
};
const tasksMade = [];
let order = 0;
const makeTask = async (list, data) => {
  const record = await call("POST", "/api/collections/tasks/records", token, { workspace, list: list.id, order: (order += 1024), ...data });
  tasksMade.push({ ...record, listName: list.def?.name ?? "Inbox" });
  return record;
};
const subtasksOf = (titles) => titles.map((title) => ({ id: uid().slice(0, 8), title, completed: chance(0.3) }));

let count = 0;
const prefixes = ["Follow up: ", "Plan: ", "Quick: "];
for (const pass of [0, 1]) for (const list of Object.values(listIds)) {
  const { def } = list;
  if (pass === 1 && ["Groceries", "Reading list", "Gifts and birthdays", "Garden"].includes(def.name)) continue;
  for (const [index, base] of def.titles.entries()) {
    if (pass === 1 && index % 3 !== 0) continue;
    const title = pass === 1 ? pick(prefixes) + base.charAt(0).toLowerCase() + base.slice(1) : base;
    const offset = planFor(def, index);
    const data = { title };
    if (offset !== null) data.dueDate = day(offset);
    if (offset !== null && offset >= 0 && !["Groceries", "Reading list"].includes(def.name) && chance(0.22)) {
      data.dueTime = pick([8, 9, 10, 11, 13, 14, 15, 16]) * 60 + pick([0, 15, 30, 45]);
      if (chance(0.7)) data.durationMinutes = pick([15, 30, 45, 60, 90]);
    }
    if (def.name !== "Groceries" && chance(0.4)) data.priority = pick(["Low", "Medium", "High", "High"]);
    if (def.name !== "Groceries" && chance(0.4)) data.tag = chance(0.2) ? `${pick(tagPool)},${pick(tagPool)}` : pick(tagPool);
    if (list.sectionIds.length > 0) data.sectionId = pick(list.sectionIds);
    if (chance(0.15)) data.description = pick(notes);
    if (def.name !== "Groceries" && chance(0.15)) data.subtasks = subtasksOf(["Draft", "Check with the team", "Send"].slice(0, 2 + Math.floor(rand() * 2)));
    if (def.folder === "Home" && chance(0.35)) data.assignee = sam.record.id;
    await makeTask(list, data);
    count++;
  }
}
// Hand-made tasks that the everyday tasks need.
const L = (name) => listIds[name];
const weekly = (weekDays, anchor) => ({ type: "weekly", interval: 1, weekDays, endType: "never", anchorDate: anchor });
const special = [
  [L("Household"), { title: "Bins out every Tuesday", dueDate: day(((2 - weekdayOf(0) + 7) % 7) || 7), recurrence: weekly([2], day(((2 - weekdayOf(0) + 7) % 7) || 7)), assignee: sam.record.id }],
  [L("Household"), { title: "Wipe the kitchen counters", dueDate: day(0), recurrence: { type: "daily", interval: 1, endType: "never", anchorDate: day(0) } }],
  [L("1:1s and team"), { title: "Weekly review", dueDate: day(((5 - weekdayOf(0) + 7) % 7) || 7), dueTime: 16 * 60, durationMinutes: 45, recurrence: weekly([5], day(((5 - weekdayOf(0) + 7) % 7) || 7)), priority: "Medium" }],
  [L("Website relaunch"), { title: longTitle, dueDate: day(3), priority: "High", tag: "deep-work,review,urgent", sectionId: L("Website relaunch").sectionIds[0] }],
  [L("Kids and school"), { title: "Pack the bag for swimming", dueDate: day(0), dueTime: 8 * 60, durationMinutes: 15, assignee: sam.record.id }],
  [L("Q1 roadmap"), { title: "Roadmap review with leadership", dueDate: day(0), dueTime: 10 * 60, durationMinutes: 60, priority: "High", tag: "meeting" }],
  [L("Customer feedback"), { title: "Call with Jelle", dueDate: day(0), dueTime: 11 * 60 + 30, durationMinutes: 30, tag: "phone" }],
  [L("Hiring"), { title: "Interview: product designer", dueDate: day(0), dueTime: 14 * 60, durationMinutes: 60, tag: "meeting" }],
  [L("Admin and finance"), { title: "Focus: finish the expense report", dueDate: day(0), dueTime: 15 * 60 + 30, durationMinutes: 45, tag: "deep-work" }],
  [L("Website relaunch"), { title: "Task with many tags", dueDate: day(2), tag: "deep-work,meeting,waiting,email,finance,errand,kids,urgent" }],
];
for (const [list, data] of special) await makeTask(list, data);
const inboxList = { id: inbox, def: { name: "Inbox" } };
for (const title of ["Look into a standing desk", "Idea: weekly digest e-mail", "Call the bank", "Buy a USB-C cable", "Birthday ideas for Dad"]) await makeTask(inboxList, { title });

// A few completed earlier (history), and some completed by Sam today.
const open = tasksMade.filter((t) => !t.recurrence && t.listName !== "Inbox");
for (const t of open.slice(0, 12)) await call("PATCH", `/api/collections/tasks/records/${t.id}`, token, { completed: true, completedAt: new Date(Date.now() - (1 + Math.floor(rand() * 6)) * 86400000).toISOString() });
const homeOpen = tasksMade.filter((t) => ["Groceries", "Household", "Kids and school"].includes(t.listName) && !t.completed && !t.recurrence).slice(12, 18);
for (const t of homeOpen) await call("PATCH", `/api/collections/tasks/records/${t.id}`, sam.token, { completed: true, completedAt: new Date().toISOString() });
for (const t of tasksMade.filter((x) => x.listName === "Household").slice(2, 4)) await call("PATCH", `/api/collections/tasks/records/${t.id}`, sam.token, { assignee: sam.record.id }).catch(() => undefined);
const taskTotal = tasksMade.length;

// ---------- pages ----------
const NS = { Paragraph: "paragraph", HeadingOne: "heading-one", HeadingTwo: "heading-two", HeadingThree: "heading-three", BulletedList: "bulleted-list", NumberedList: "numbered-list", TodoList: "todo-list", Blockquote: "blockquote" };
class Doc {
  constructor() { this.blocks = {}; this.n = 0; }
  add(type, text, props = {}) {
    const id = uid();
    this.blocks[id] = { id, type, meta: { order: this.n++, depth: 0 }, value: [{ id: uid(), type: NS[type], children: [{ text }], props: { nodeType: "block", ...props } }] };
    return this;
  }
  p(t) { return this.add("Paragraph", t); }
  h1(t) { return this.add("HeadingOne", t); }
  h2(t) { return this.add("HeadingTwo", t); }
  h3(t) { return this.add("HeadingThree", t); }
  ul(...ts) { ts.forEach((t) => this.add("BulletedList", t)); return this; }
  ol(...ts) { ts.forEach((t) => this.add("NumberedList", t)); return this; }
  todo(...ts) { ts.forEach((t, i) => this.add("TodoList", t, { checked: i % 3 === 1 })); return this; }
  quote(t) { return this.add("Blockquote", t); }
  link(item) {
    const id = uid();
    this.blocks[id] = { id, type: "InternalLink", meta: { order: this.n++, depth: 0 }, value: [{ id: uid(), type: "internal-link", children: [{ text: "" }], props: { nodeType: "void", linkedId: item.id, taskId: "", listId: "", title: item.name.replace(/\.dpages?$/, "") } }] };
    return this;
  }
  table(rows) {
    const id = uid();
    const cell = (text, header) => ({ id: uid(), type: "table-data-cell", props: { width: 180, asHeader: header, backgroundColor: null }, children: [{ text }] });
    this.blocks[id] = { id, type: "AdvancedTable", meta: { order: this.n++, depth: 0 }, value: [{ id: uid(), type: "table", props: { headerRow: true, headerColumn: false, alternatingRows: true, columnBackgroundColors: {}, columnAlignments: {} }, children: rows.map((r, i) => ({ id: uid(), type: "table-row", props: { backgroundColor: null }, children: r.map((c) => cell(c, i === 0)) })) }] };
    return this;
  }
}
let pageCount = 0;
const makePage = async (parent, name, doc, tags) => {
  const record = await call("POST", "/api/collections/items/records", token, { workspace, parent, name: `${name}.dpage`, type: "page", doc: doc.blocks, ...(tags ? { tags } : {}) });
  pageCount++;
  return record;
};
const makeFolder = (parent, name) => createItem({ parent, name, type: "folder" });
// Makes `children` (pages, or the page folders `nest` returned) subpages of the page; returns its page folder.
const nest = async (parentPage, children) => (await call("POST", `/api/items/${parentPage.id}/nest`, token, { ids: children.map((c) => c.id), conflict: "suffix" })).items.find((i) => i.type === "folder");
const small = (title, ...lines) => { const d = new Doc(); lines.forEach((l) => d.p(l)); return d; };

// Project wiki, three levels deep: Atlas > Architecture > Data model ...
const wikiParent = await makeFolder(pagesFolder, "Projects");
const atlas = await makePage(wikiParent, "Atlas project", new Doc().h2("Goal").p("Atlas is the rebuilt customer portal. This wiki holds the decisions, the architecture and the way we work.").h2("Status").todo("Design signed off", "API v2 in staging", "Beta with ten customers").h2("Where to start").ul("Architecture overview", "Release process", "Decisions log"), ["project", "wiki"]);
const leaf = async (title, parts) => makePage(wikiParent, title, parts, ["wiki"]);
const dataModel = await leaf("Data model", new Doc().h2("Entities").p("Accounts own workspaces; workspaces own projects; projects own documents.").table([["Entity", "Owner", "Notes"], ["Account", "Billing", "One per company"], ["Workspace", "Product", "Has members and roles"], ["Project", "Product", "Archived, never deleted"]]).h2("Rules").ol("Every row has a workspace.", "Soft delete only.", "Ids are 15 characters."));
const apiDesign = await leaf("API design", new Doc().h2("Principles").ul("Resources, not actions.", "Cursor pagination everywhere.", "Errors are JSON with a stable code.").quote("Make the easy thing obvious and the hard thing possible."));
const authPage = await leaf("Authentication", new Doc().h2("Sign-in").p("Passwords with a second step for admins.").h2("Sessions").ul("30 days, refreshed on use", "Revoked on password change"));
const arch = await makePage(wikiParent, "Architecture", new Doc().h2("Overview").p("A Go service, a React client and one database. The client works offline and syncs.").link(dataModel), ["wiki"]);
const releaseChecklist = await leaf("Release checklist", new Doc().h2("Before").todo("Changelog written", "Migrations tested on a copy", "Feature flags set").h2("After").todo("Smoke test", "Tell support"));
const onboarding = await leaf("Onboarding new developers", new Doc().h2("Day one").todo("Laptop and accounts", "Clone the repo and run make dev", "Read the architecture page"));
const processPage = await makePage(wikiParent, "Process", new Doc().h2("How we work").p("Two-week sprints, a demo on Friday, a retro every other Friday.").link(releaseChecklist), ["wiki"]);
const decisions = await makePage(wikiParent, "Decisions", new Doc().h2("Log").p("Short records of choices and why we made them."), ["wiki", "decision"]);
const adrs = [];
for (const [n, t] of [[1, "Use one database"], [2, "Soft delete everywhere"], [3, "Offline first"], [4, "No microservices"]]) adrs.push(await leaf(`ADR-00${n} ${t}`, new Doc().h2("Context").p("What forced the decision.").h2("Decision").p(t + ".").h2("Consequences").ul("Simpler to run", "Harder to scale beyond one box")));
const archFolder = await nest(arch, [dataModel, apiDesign, authPage]);
const processFolder = await nest(processPage, [releaseChecklist, onboarding]);
const decisionsFolder = await nest(decisions, adrs);
await nest(atlas, [archFolder, processFolder, decisionsFolder]);

// The long essay: about 3,000 words.
const sentences = ["The web used to feel like a place you walked through, and now it feels like a place that walks through you.", "Speed is not the same as haste, and a fast page can still be a slow experience if it asks for attention it has not earned.", "When a tool disappears into the work, the work gets better; when the tool demands to be admired, the work stalls.", "Every notification is a small bet that your attention is worth more to someone else than to you.", "A slow web is not a nostalgic web: it keeps the best of what we learned and drops the habit of measuring everything in clicks.", "I keep a paper notebook on my desk, and every time I reach for it I notice how quiet the page is.", "Good software is mostly a long list of things that do not happen, such as lost drafts, surprise reloads and silent failures.", "People forgive missing features far more easily than they forgive lost work.", "The best interfaces are boring in the way a good chair is boring: you only notice them when they are wrong.", "Offline should be the default state of software, with the network as a pleasant extra that brings your friends along.", "Writing in public changes what you write, and writing in private changes what you dare to think.", "A library is a machine for turning silence into attention, and the web could learn from its rules.", "We talk about information overload when we mean choice overload, and about distraction when we mean design.", "Notes are only useful if you can find them again without remembering exactly where you put them.", "Links between ideas are worth more than the ideas themselves, because that is where thinking happens.", "The cost of an extra step is paid every day by every person, and it is never on the roadmap.", "Small delays teach people to expect less, and expecting less is how a product slowly dies.", "There is a kind of dignity in software that does one thing, does it well, and then gets out of the way."];
const essay = new Doc().h2("Introduction").p("This essay is an attempt to say what a calmer, faster and more honest web would look like, and what we can do today to move towards it.");
const topics = ["Attention", "Speed", "Ownership", "Memory", "Links", "Craft", "Offline", "Writing", "Reading", "Tools", "Habits", "Conclusion"];
let words = 0;
for (const [ti, topic] of topics.entries()) {
  essay.h2(`${ti + 1}. ${topic}`);
  for (let para = 0; para < (ti % 2 === 0 ? 3 : 2); para++) {
    const text = Array.from({ length: 5 + Math.floor(rand() * 2) }, () => pick(sentences)).join(" ");
    words += text.split(/\s+/).length;
    essay.p(text);
  }
  if (ti % 3 === 0) essay.ul("Keep it small", "Keep it yours", "Keep it fast");
  if (ti === 2) essay.todo("Re-read the chapter on ownership", "Add two citations", "Cut 200 words");
  if (ti === 4) essay.table([["Idea", "Source", "Page"], ["Attention is scarce", "Simon, 1971", "40"], ["Links as thought", "Bush, 1945", "101"], ["Slow media", "Ong, 1982", "77"]]);
  if (ti === 5) essay.h3("A note on craft").quote("The details are not the details; they make the design.");
  if (ti === 7) essay.ol("Write badly first", "Edit for the reader", "Leave it overnight");
  if (ti === 8) essay.link(dataModel).link(atlas);
}
const essayPage = await makePage(pagesFolder, "The slow web (essay)", essay, ["essay", "writing"]);

// Recipes with checklists.
const recipesFolder = await makeFolder(pagesFolder, "Recipes");
const recipes = [["Pancakes", ["200 g flour", "2 eggs", "300 ml milk", "pinch of salt", "butter for the pan"]], ["Tomato soup", ["1 kg tomatoes", "1 onion", "2 cloves garlic", "stock", "basil"]], ["Shakshuka", ["6 eggs", "1 tin tomatoes", "1 pepper", "cumin", "feta"]], ["Banana bread", ["3 ripe bananas", "250 g flour", "100 g sugar", "2 eggs", "walnuts"]], ["Lasagne", ["500 g mince", "lasagne sheets", "passata", "bechamel", "parmesan"]], ["Dal", ["red lentils", "coconut milk", "ginger", "turmeric", "spinach"]], ["Apple crumble", ["6 apples", "100 g oats", "80 g butter", "cinnamon"]], ["Pizza dough", ["500 g flour", "7 g yeast", "300 ml water", "salt", "olive oil"]]];
for (const [name, ingredients] of recipes) await makePage(recipesFolder, name, new Doc().h2("Ingredients").todo(...ingredients).h2("Method").ol("Prepare everything first.", "Cook it gently.", "Taste, then add salt.").p("Serves four. The kids like it with extra cheese."), ["recipe"]);

// Meeting notes.
const meetingsFolder = await makeFolder(pagesFolder, "Meetings");
const meetings = ["Sprint planning", "Retro", "Roadmap review", "1:1 with Mila", "Customer call: Acme", "Design critique", "All-hands", "Offsite planning"];
for (const [i, name] of meetings.entries()) await makePage(meetingsFolder, `${name} (${day(-i * 3)})`, new Doc().h2("Agenda").ul("Updates", "Blockers", "Decisions").h2("Notes").p("We agreed to keep the scope small and to ship on Thursday.").h2("Actions").todo("Send the notes", "Book the follow-up", "Update the roadmap"), ["meeting"]);

// Reading notes, travel, school, a few loose pages.
const readingFolder = await makeFolder(pagesFolder, "Reading notes");
for (const [name, quote] of [["The Overstory", "Trees talk, slowly."], ["Four Thousand Weeks", "Time is not a resource."], ["Seeing Like a State", "Legibility is a form of power."], ["The Pragmatic Programmer", "Care about your craft."], ["Braiding Sweetgrass", "Gratitude as a practice."], ["How to Take Smart Notes", "Write to think."]]) await makePage(readingFolder, name, new Doc().h2("Summary").p("My notes while reading.").quote(quote).h2("Ideas to use").ul("A", "B"), ["reading"]);
const homeFolder = await makeFolder(pagesFolder, "Home and family");
const packing = await makePage(homeFolder, "Packing list: coast holiday", new Doc().h2("Clothes").todo("Rain jackets", "Swimming things", "Walking shoes").h2("Kids").todo("Books", "Cards", "Snacks for the ferry").h2("Documents").todo("Passports", "Insurance", "Ferry tickets"), ["travel"]);
for (const name of ["School: term dates", "School: swimming days", "School: lunch menu", "Wi-Fi and house codes", "Emergency numbers", "Gift ideas", "Chores rota", "Birthday party plan"]) await makePage(homeFolder, name, new Doc().h2(name).p("Kept here so Sam and I find it fast.").ul("First thing", "Second thing", "Third thing"), ["family"]);
for (const name of ["Ideas", "Inbox notes", "Book club", "Weekend plans", "Questions for the plumber", "Bike service", "Learning Spanish", "Home network", "Photos to print", "Quotes"]) await makePage(pagesFolder, name, new Doc().p("A few lines to come back to.").ul("One", "Two"), name === "Ideas" ? ["ideas"] : undefined);

// Journal: the past week.
const prompts = ["Slept badly, but the morning run helped.", "Long planning day. The roadmap finally has a shape.", "School run, then deep work until lunch.", "Quiet day. Wrote 800 words of the essay.", "Dinner with friends; pancakes with the kids.", "Cleared the inbox and the overdue tasks.", "Rain all day, good for reading."];
for (let i = 0; i < 7; i++) await makePage(journalFolder, day(-i), new Doc().h2("Journal").p(prompts[i]).h2("Gratitude").ul("Coffee", "Family").h2("Tomorrow").todo("The most important thing"), i % 2 === 0 ? ["journal"] : undefined);

console.log(JSON.stringify({ workspace, users: ["demo@drift.example", "sam@drift.example"], password: PASSWORD, lists: Object.keys(listIds).length, tasks: taskTotal, pages: pageCount, essayWords: words, essayId: essayPage.id, packing: packing.id }));
