import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Write } from "./files";

type Theme = { ink: string; bg: string; panel: string; accent: string; onAccent: string; display: string; body: string; radius: string; layout: "split" | "banner" | "editorial" | "stack"; motif: "weave" | "arcs" | "grid" | "sun" | "waves" };
type Item = [title: string, text: string];
type Template = {
  id: string; name: string; category: string; theme: Theme; tagline: string; intro: string; cta: string;
  sections: { id: string; nav: string; title: string; lead?: string; items: Item[]; style: "cards" | "list" | "steps" | "faq" | "prices" }[];
  about: { title: string; text: string[] }; contact: { title: string; text: string; fields?: [name: string, label: string, type?: string][] };
};

const serif = "Georgia, 'Iowan Old Style', 'Times New Roman', serif", sans = "'Segoe UI', system-ui, -apple-system, Roboto, sans-serif", human = "Optima, Candara, 'Gill Sans', 'Noto Sans', sans-serif", slab = "Rockwell, 'Roboto Slab', 'DejaVu Serif', Georgia, serif";
const themes = {
  ledger: { ink: "#14213d", bg: "#ffffff", panel: "#eef2f7", accent: "#1f4fa3", onAccent: "#ffffff", display: sans, body: sans, radius: "6px", layout: "split", motif: "grid" },
  harvest: { ink: "#23301f", bg: "#fbfaf5", panel: "#e9eedd", accent: "#3f6b2a", onAccent: "#ffffff", display: human, body: human, radius: "18px", layout: "banner", motif: "sun" },
  campus: { ink: "#1d2238", bg: "#ffffff", panel: "#f0f1fa", accent: "#8a1538", onAccent: "#ffffff", display: serif, body: sans, radius: "2px", layout: "split", motif: "arcs" },
  clinic: { ink: "#12313a", bg: "#ffffff", panel: "#e6f3f3", accent: "#0b6e75", onAccent: "#ffffff", display: human, body: sans, radius: "14px", layout: "split", motif: "waves" },
  chapel: { ink: "#2b2140", bg: "#fdfcff", panel: "#efeaf7", accent: "#5b3a8c", onAccent: "#ffffff", display: serif, body: human, radius: "4px", layout: "banner", motif: "arcs" },
  studio: { ink: "#161616", bg: "#f4f4f1", panel: "#e4e4dd", accent: "#c8371b", onAccent: "#ffffff", display: sans, body: sans, radius: "0px", layout: "editorial", motif: "grid" },
  journal: { ink: "#1b1b1b", bg: "#ffffff", panel: "#f3f0ea", accent: "#7a3b12", onAccent: "#ffffff", display: serif, body: serif, radius: "0px", layout: "editorial", motif: "weave" },
  market: { ink: "#2a1a10", bg: "#fffdf9", panel: "#f8ead6", accent: "#a83f0f", onAccent: "#ffffff", display: slab, body: sans, radius: "10px", layout: "stack", motif: "weave" },
  coast: { ink: "#0f2a3d", bg: "#fdfefe", panel: "#e4eff5", accent: "#0f5d85", onAccent: "#ffffff", display: serif, body: human, radius: "3px", layout: "banner", motif: "waves" },
} satisfies Record<string, Theme>;

const T: Template[] = [
  { id: "business", name: "Business", category: "Business", theme: themes.ledger, tagline: "Practical advice for growing businesses", intro: "[Company name] helps owners set up, manage and grow. Tell visitors here what you do and who it is for.", cta: "Request a call",
    sections: [{ id: "services", nav: "Services", title: "What we do", style: "cards", items: [["Business planning", "Clear plans, budgets and targets your team can follow."], ["Bookkeeping", "Accurate monthly records, so you know where you stand."], ["Training", "Short, practical sessions for managers and staff."]] }, { id: "process", nav: "How it works", title: "How we work with you", style: "steps", items: [["Talk", "We learn about your business and what you need."], ["Plan", "You get a written proposal with scope and price."], ["Deliver", "We do the work and report back each month."]] }],
    about: { title: "About [Company name]", text: ["Say when you started, where you are based and what you are known for.", "Mention the kinds of clients you serve and what they can expect from you."] }, contact: { title: "Request a call", text: "Leave your details and we will call you back." } },
  { id: "corporate", name: "Corporate", category: "Corporate", theme: { ...themes.ledger, accent: "#0d5c4a", panel: "#ecf3f0", layout: "banner", motif: "weave" }, tagline: "Building lasting value across our markets", intro: "[Company name] operates across several sectors. Summarise the group and its purpose here.", cta: "Contact the group",
    sections: [{ id: "divisions", nav: "Divisions", title: "Our divisions", style: "cards", items: [["[Division one]", "What it makes or does, and for whom."], ["[Division two]", "What it makes or does, and for whom."], ["[Division three]", "What it makes or does, and for whom."]] }, { id: "governance", nav: "Governance", title: "How we are run", style: "list", items: [["Board and leadership", "Introduce the people accountable for the company."], ["Ethics", "State the standards you hold suppliers and staff to."], ["Reports", "Link to annual reports and policies."]] }],
    about: { title: "Who we are", text: ["Describe the company's history and ownership.", "Explain its priorities for the coming years."] }, contact: { title: "Contact the group", text: "For partnerships, media and general questions." } },
  { id: "ngo", name: "NGO", category: "NGO", theme: themes.harvest, tagline: "Stronger communities, led by the people who live in them", intro: "[Organisation name] works with local groups on education, water and livelihoods. Describe your mission in one or two sentences.", cta: "Get involved",
    sections: [{ id: "work", nav: "Our work", title: "Where we focus", lead: "Replace these with your own programmes.", style: "cards", items: [["Education", "Helping children stay in school and learn well."], ["Clean water", "Safe water points, run by local committees."], ["Livelihoods", "Skills and savings groups for young people and women."]] }, { id: "help", nav: "Get involved", title: "Ways to help", style: "list", items: [["Volunteer", "Tell people what you need, where, and for how long."], ["Partner", "Invite schools, companies and other organisations to work with you."], ["Give", "Explain how to donate and how the money is used."]] }],
    about: { title: "Our story", text: ["Explain who founded the organisation and why.", "Add your registration number and link to your reports, so supporters can check your work."] }, contact: { title: "Get involved", text: "Tell us how you would like to help." } },
  { id: "education", name: "Education and training", category: "Education", theme: { ...themes.campus, accent: "#24478f", motif: "grid", layout: "stack" }, tagline: "Learn skills you can use straight away", intro: "[Institute name] offers short courses taught by working professionals. Say who your courses are for.", cta: "Apply now",
    sections: [{ id: "courses", nav: "Courses", title: "Courses", style: "cards", items: [["Digital skills", "Office tools, email and working safely online."], ["Web development", "Build and publish websites from the ground up."], ["Business and finance", "Plan, price and keep good records."]] }, { id: "faq", nav: "Questions", title: "Before you apply", style: "faq", items: [["Do I need experience?", "State the entry requirements for each course."], ["When do classes run?", "Give days, times and start dates."], ["How do I pay?", "List fees, instalments and payment methods."]] }],
    about: { title: "How we teach", text: ["Describe class sizes, facilities and teaching methods.", "Explain the certificate or award that students receive."] }, contact: { title: "Apply now", text: "Send your details and we will reply with the next steps.", fields: [["course", "Course you want"]] } },
  { id: "school", name: "School", category: "School", theme: themes.campus, tagline: "A school where every child is known", intro: "[School name] serves pupils from [ages or grades] in [town]. Introduce your school to new families.", cta: "Ask about admission",
    sections: [{ id: "academics", nav: "Academics", title: "Learning at each stage", style: "cards", items: [["Early years", "Play, language and first numbers."], ["Primary", "Strong reading, writing, maths and science."], ["Secondary", "Exam preparation with guidance on what comes next."]] }, { id: "admissions", nav: "Admissions", title: "How to join", style: "steps", items: [["Visit", "Book a tour and meet the teachers."], ["Apply", "Send the form with your child's records."], ["Enrol", "Confirm the place and pay the first fees."]] }],
    about: { title: "Welcome from the head", text: ["Add a short welcome from the head teacher.", "Mention your values, facilities and activities."] }, contact: { title: "Ask about admission", text: "Tell us about your child and we will be in touch.", fields: [["grade", "Class or grade"]] } },
  { id: "hospital", name: "Hospital or clinic", category: "Hospital", theme: themes.clinic, tagline: "Care close to home", intro: "[Clinic name] provides outpatient, maternity and laboratory services in [town]. In an emergency, call [emergency number].", cta: "Request an appointment",
    sections: [{ id: "services", nav: "Services", title: "Our services", style: "cards", items: [["General consultation", "See a clinician about new or ongoing health concerns."], ["Maternity", "Care before, during and after birth."], ["Laboratory", "Tests on site, with results explained to you."]] }, { id: "visit", nav: "Your visit", title: "Before you come", style: "faq", items: [["When are you open?", "List opening hours for each department."], ["What should I bring?", "Identification, insurance card and any current medicines."], ["Which insurance do you accept?", "List the schemes you work with."]] }],
    about: { title: "About the clinic", text: ["Introduce the clinical team and their qualifications.", "Add licence details and the area you serve."] }, contact: { title: "Request an appointment", text: "Do not use this form for emergencies. We will confirm your time by phone.", fields: [["date", "Preferred date", "date"]] } },
  { id: "church", name: "Church", category: "Church", theme: themes.chapel, tagline: "Come as you are. There is a place for you.", intro: "[Church name] meets every Sunday at [time] in [place]. Visitors are always welcome.", cta: "Plan your visit",
    sections: [{ id: "services", nav: "Services", title: "When we meet", style: "list", items: [["Sunday worship", "[Time], main hall. Children's church runs alongside."], ["Midweek prayer", "[Day and time]."], ["Youth fellowship", "[Day and time], ages [range]."]] }, { id: "ministries", nav: "Ministries", title: "Take part", style: "cards", items: [["Music", "Sing or play with the worship team."], ["Outreach", "Serve families in our community."], ["Small groups", "Meet in homes to study and pray."]] }],
    about: { title: "What we believe", text: ["Summarise your beliefs in plain language.", "Introduce your pastor and leaders."] }, contact: { title: "Plan your visit", text: "Let us know you are coming, or ask for prayer." } },
  { id: "portfolio", name: "Portfolio", category: "Portfolio", theme: themes.studio, tagline: "[Your name] designs brands and digital products", intro: "Based in [city], working with clients anywhere. Say what you do best in one sentence.", cta: "Start a project",
    sections: [{ id: "work", nav: "Work", title: "Selected work", style: "list", items: [["[Project one]", "The client, the problem and what changed as a result."], ["[Project two]", "The client, the problem and what changed as a result."], ["[Project three]", "The client, the problem and what changed as a result."]] }, { id: "services", nav: "Services", title: "What I can help with", style: "cards", items: [["Identity", "Names, logos and guidelines."], ["Websites", "Design and build, ready to publish."], ["Print", "Reports, packaging and signs."]] }],
    about: { title: "About me", text: ["Give your background and the kind of work you enjoy.", "Mention tools, languages and availability."] }, contact: { title: "Start a project", text: "Share your idea, budget and timing." } },
  { id: "blog", name: "Blog", category: "Blog", theme: themes.journal, tagline: "[Blog name]: notes on work, food and city life", intro: "Tell readers what you write about and how often.", cta: "Get new posts",
    sections: [{ id: "posts", nav: "Posts", title: "Latest posts", style: "list", items: [["[First post title]", "One or two sentences that make someone want to read on."], ["[Second post title]", "One or two sentences that make someone want to read on."], ["[Third post title]", "One or two sentences that make someone want to read on."]] }, { id: "topics", nav: "Topics", title: "Browse by topic", style: "cards", items: [["Work", "Lessons from building things."], ["Food", "Recipes and places to eat."], ["City", "Walks, people and history."]] }],
    about: { title: "About the writer", text: ["Introduce yourself.", "Say how readers can reply or suggest a topic."] }, contact: { title: "Get new posts", text: "Leave your email and I will write when there is something new." } },
  { id: "shop", name: "Shop", category: "E-commerce", theme: themes.market, tagline: "Made by hand, sent to your door", intro: "[Shop name] sells [products] from [place]. This template takes order requests; ask the AI to add products or a full online checkout.", cta: "Order now",
    sections: [{ id: "products", nav: "Products", title: "Popular products", style: "prices", items: [["[Product one]", "[Price]. Material, size and care."], ["[Product two]", "[Price]. Material, size and care."], ["[Product three]", "[Price]. Material, size and care."]] }, { id: "delivery", nav: "Delivery", title: "Delivery and returns", style: "faq", items: [["Where do you deliver?", "List areas, prices and times."], ["How do I pay?", "List mobile money, card or cash on delivery."], ["Can I return an item?", "Explain your returns policy."]] }],
    about: { title: "Who makes it", text: ["Tell the story of the makers and materials.", "Explain how buying supports them."] }, contact: { title: "Order now", text: "Tell us what you want and where you are. We will confirm the price.", fields: [["product", "Product and quantity"]] } },
  { id: "landing", name: "Landing page", category: "Landing page", theme: { ...themes.studio, bg: "#ffffff", panel: "#eef0fb", ink: "#171a33", accent: "#2f3fb0", radius: "12px", layout: "stack", motif: "arcs" }, tagline: "Send invoices and get paid from your phone", intro: "Replace this with the one thing your product does for people. Keep it short.", cta: "Join the waiting list",
    sections: [{ id: "features", nav: "Features", title: "Why people use it", style: "cards", items: [["Quick to start", "Say how fast someone gets their first result."], ["Works offline", "Name the problem your product avoids."], ["Clear pricing", "Explain what it costs, with no surprises."]] }, { id: "questions", nav: "Questions", title: "Common questions", style: "faq", items: [["When does it launch?", "Give a date or a season."], ["What will it cost?", "State the price or the free offer."]] }],
    about: { title: "Who is behind it", text: ["Introduce the team in two sentences.", "Say why you are the right people to build this."] }, contact: { title: "Join the waiting list", text: "We will email you once, when it is ready." } },
  { id: "news", name: "News and media", category: "News and media", theme: { ...themes.journal, accent: "#a3121c", panel: "#f2f2f2" }, tagline: "[Publication name]: independent reporting from [region]", intro: "Summarise what you cover and who you serve.", cta: "Send a tip",
    sections: [{ id: "top", nav: "Top stories", title: "Top stories", style: "list", items: [["[Lead headline]", "The most important fact, in one sentence. By [Reporter]."], ["[Second headline]", "The most important fact, in one sentence. By [Reporter]."], ["[Third headline]", "The most important fact, in one sentence. By [Reporter]."]] }, { id: "sections", nav: "Sections", title: "Sections", style: "cards", items: [["Politics", "Government, elections and policy."], ["Business", "Markets, jobs and companies."], ["Sport", "Results, fixtures and features."]] }],
    about: { title: "About our newsroom", text: ["Name the editor and owner.", "Link to your ethics and corrections policy."] }, contact: { title: "Send a tip", text: "Tell us what you know. We protect our sources." } },
  { id: "hotel", name: "Hotel", category: "Hotel and restaurant", theme: themes.coast, tagline: "A quiet stay by the water", intro: "[Hotel name] has [number] rooms in [place], with breakfast included. Describe what makes it special.", cta: "Request a booking",
    sections: [{ id: "rooms", nav: "Rooms", title: "Rooms", style: "prices", items: [["Standard room", "[Price] a night. Sleeps two."], ["Family room", "[Price] a night. Sleeps four."], ["Suite", "[Price] a night. Separate sitting room."]] }, { id: "stay", nav: "Your stay", title: "Good to know", style: "faq", items: [["Check-in and check-out", "Give the times."], ["Getting here", "Directions and airport pickup."], ["Food", "Breakfast, restaurant hours and dietary needs."]] }],
    about: { title: "About the hotel", text: ["Describe the setting and the people who run it.", "Mention facilities such as parking, wifi and event space."] }, contact: { title: "Request a booking", text: "We will reply to confirm availability and price.", fields: [["arrive", "Arrive", "date"], ["leave", "Leave", "date"]] } },
  { id: "restaurant", name: "Restaurant", category: "Hotel and restaurant", theme: { ...themes.market, bg: "#14201b", ink: "#f3eee1", panel: "#1e2f28", accent: "#e8b04a", onAccent: "#14201b", display: serif, layout: "banner", motif: "sun" }, tagline: "Charcoal, spice and long evenings", intro: "[Restaurant name] cooks [cuisine] in [place]. Open [days and hours].", cta: "Book a table",
    sections: [{ id: "menu", nav: "Menu", title: "From the menu", style: "prices", items: [["[Starter]", "[Price]. Main ingredients."], ["[Main dish]", "[Price]. Main ingredients."], ["[Dessert]", "[Price]. Main ingredients."]] }, { id: "visit", nav: "Visit", title: "Visit us", style: "list", items: [["Hours", "[Days and hours]"], ["Address", "[Street, area, city]"], ["Groups", "Tell guests about private dining and events."]] }],
    about: { title: "The kitchen", text: ["Introduce the chef and the idea behind the food.", "Mention where your ingredients come from."] }, contact: { title: "Book a table", text: "We will confirm by phone or message.", fields: [["date", "Date", "date"], ["guests", "Guests", "number"]] } },
  { id: "realestate", name: "Real estate", category: "Real estate", theme: { ...themes.coast, accent: "#74502a", panel: "#f3eee7", ink: "#25201a", bg: "#ffffff", motif: "grid", layout: "split" }, tagline: "Homes and land with clear paperwork", intro: "[Agency name] sells, lets and manages property in [area]. We check title before we list.", cta: "Book a viewing",
    sections: [{ id: "listings", nav: "Listings", title: "Current listings", style: "prices", items: [["[Property one]", "[Price]. Bedrooms, area and location."], ["[Property two]", "[Price]. Bedrooms, area and location."], ["[Property three]", "[Price]. Bedrooms, area and location."]] }, { id: "services", nav: "Services", title: "How we help", style: "cards", items: [["Buying", "Search, viewings and title checks."], ["Selling", "Valuation, photos and marketing."], ["Management", "Tenants, repairs and rent collection."]] }],
    about: { title: "About the agency", text: ["Give your licence number and the areas you cover.", "Introduce the agents."] }, contact: { title: "Book a viewing", text: "Tell us which property and when suits you.", fields: [["property", "Property"]] } },
];

const e = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function motif(m: Theme["motif"]) {
  const shapes = {
    weave: Array.from({ length: 6 }, (_, r) => Array.from({ length: 6 }, (_, c) => `<rect x="${c * 70 + 6}" y="${r * 70 + 6}" width="${(r + c) % 2 ? 58 : 22}" height="${(r + c) % 2 ? 22 : 58}" fill="${(r * c) % 3 ? "var(--accent)" : "var(--ink)"}" opacity="${0.35 + ((r + c) % 4) * 0.2}"/>`).join("")).join(""),
    arcs: Array.from({ length: 5 }, (_, i) => `<path d="M${40 + i * 34} 420V${210}a${170 - i * 34} ${170 - i * 34} 0 0 1 ${340 - i * 68} 0V420" fill="none" stroke="${i % 2 ? "var(--ink)" : "var(--accent)"}" stroke-width="16"/>`).join(""),
    grid: Array.from({ length: 16 }, (_, i) => `<rect x="${(i % 4) * 105 + 4}" y="${Math.floor(i / 4) * 105 + 4}" width="97" height="97" fill="${[1, 6, 8, 15].includes(i) ? "var(--accent)" : [3, 12].includes(i) ? "var(--ink)" : "none"}" stroke="var(--ink)" stroke-opacity=".25"/>`).join(""),
    sun: `<circle cx="210" cy="250" r="110" fill="var(--accent)"/>${Array.from({ length: 5 }, (_, i) => `<path d="M0 ${300 + i * 28}q105 -${34 - i * 4} 210 0t210 0" fill="none" stroke="var(--ink)" stroke-width="8" opacity="${0.9 - i * 0.15}"/>`).join("")}`,
    waves: Array.from({ length: 9 }, (_, i) => `<path d="M0 ${50 + i * 42}q52 -34 105 0t105 0 105 0 105 0" fill="none" stroke="${i % 3 ? "var(--accent)" : "var(--ink)"}" stroke-width="${4 + i}" opacity="${0.3 + i * 0.07}"/>`).join(""),
  };
  return `<svg class="motif" viewBox="0 0 420 420" aria-hidden="true" preserveAspectRatio="xMidYMid slice">${shapes[m]}</svg>`;
}

function section(s: Template["sections"][number]) {
  const body = s.style === "faq" ? `<div class="faq">\n${s.items.map(([t, d]) => `        <details>\n          <summary>${e(t)}</summary>\n          <p>${e(d)}</p>\n        </details>`).join("\n")}\n      </div>`
    : `<${s.style === "steps" ? "ol" : "ul"} class="${s.style}">\n${s.items.map(([t, d]) => `        <li>\n          <h3>${e(t)}</h3>\n          <p>${e(d)}</p>\n        </li>`).join("\n")}\n      </${s.style === "steps" ? "ol" : "ul"}>`;
  return `    <section id="${s.id}">\n      <h2>${e(s.title)}</h2>\n${s.lead ? `      <p class="lead">${e(s.lead)}</p>\n` : ""}      ${body}\n    </section>`;
}
const shell = (t: Template, name: string, title: string, description: string, main: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(title)}</title>
  <meta name="description" content="${e(description).replace(/"/g, "&quot;")}">
  <meta property="og:title" content="${e(title).replace(/"/g, "&quot;")}">
  <meta property="og:type" content="website">
  <link rel="stylesheet" href="css/style.css">
</head>
<body class="${t.theme.layout}">
  <a class="skip" href="#main">Skip to content</a>
  <header class="site">
    <a class="brand" href="index.html">${e(name)}</a>
    <button class="menu" aria-expanded="false" aria-controls="nav">Menu</button>
    <nav id="nav" aria-label="Main">
${t.sections.map((s) => `      <a href="index.html#${s.id}">${e(s.nav)}</a>`).join("\n")}
      <a href="about.html">About</a>
      <a class="button" href="contact.html">${e(t.cta)}</a>
    </nav>
  </header>
  <main id="main">
${main}
  </main>
  <footer class="site">
    <p>${e(name)}</p>
    <p>[Address] · [Phone number] · [Email address]</p>
  </footer>
  <script src="js/main.js" defer></script>
</body>
</html>
`;

const css = (h: Theme) => `:root {
  --ink: ${h.ink}; --bg: ${h.bg}; --panel: ${h.panel}; --accent: ${h.accent}; --on-accent: ${h.onAccent};
  --display: ${h.display}; --body: ${h.body}; --radius: ${h.radius};
  --line: color-mix(in srgb, var(--ink) 18%, transparent);
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 1.0625rem/1.65 var(--body); }
h1, h2, h3 { font-family: var(--display); line-height: 1.12; text-wrap: balance; margin: 0 0 .6em; }
h1 { font-size: clamp(2.3rem, 6vw, 4.25rem); letter-spacing: -.02em; } h2 { font-size: clamp(1.6rem, 3.5vw, 2.4rem); } h3 { font-size: 1.2rem; }
p { margin: 0 0 1em; max-width: 62ch; } a { color: inherit; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
.skip { position: absolute; left: -999px; } .skip:focus { left: 1rem; top: 1rem; background: var(--bg); padding: .5rem 1rem; z-index: 9; }
.button, button[type=submit] { display: inline-block; font: inherit; font-weight: 600; background: var(--accent); color: var(--on-accent); border: 0; border-radius: var(--radius); padding: .75em 1.3em; text-decoration: none; cursor: pointer; }
.button:hover, button[type=submit]:hover { filter: brightness(1.12); }
header.site, footer.site, main > section, .hero { padding-inline: clamp(1.25rem, 5vw, 5rem); }
header.site { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-block: 1rem; border-bottom: 1px solid var(--line); }
.brand { font: 700 1.2rem var(--display); text-decoration: none; } nav { display: flex; align-items: center; gap: 1.5rem; } nav a:not(.button) { text-decoration: none; } nav a:not(.button):hover { text-decoration: underline; text-underline-offset: .3em; }
.menu { display: none; font: inherit; background: none; color: inherit; border: 1px solid var(--line); border-radius: var(--radius); padding: .4em .9em; }
main > section { padding-block: clamp(3rem, 8vw, 6.5rem); } main > section:nth-of-type(odd) { background: var(--panel); }
.lead { font-size: 1.15rem; } ul, ol { list-style: none; padding: 0; margin: 1.75rem 0 0; }
.motif { display: block; width: 100%; }
.cards { display: grid; gap: 1.25rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); } .cards li { background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 1.6rem; } section:nth-of-type(even) .cards li { background: var(--panel); border: 0; }
.list li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 1rem 2rem; padding: 1.4rem 0; border-top: 1px solid var(--line); } .list p { margin: 0; }
.steps { counter-reset: s; display: grid; gap: 2rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); } .steps li { counter-increment: s; border-top: 3px solid var(--accent); padding-top: 1rem; } .steps h3::before { content: counter(s) ". "; }
.prices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 0 3rem; } .prices li { border-bottom: 1px dashed var(--line); padding: 1.2rem 0; } .prices p { margin: 0; }
details { border-top: 1px solid var(--line); padding: 1.1rem 0; } summary { cursor: pointer; font: 600 1.15rem var(--display); } details p { margin: .8rem 0 0; }
form { display: grid; gap: 1.1rem; max-width: 34rem; margin-top: 1.5rem; } label { display: grid; gap: .35rem; font-weight: 600; }
input, textarea { font: inherit; color: inherit; background: var(--bg); border: 1px solid color-mix(in srgb, var(--ink) 45%, transparent); border-radius: var(--radius); padding: .7em; width: 100%; }
footer.site { padding-block: 2.5rem; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: .5rem 2rem; justify-content: space-between; } footer p { margin: 0; }
${{
  split: ".hero { display: grid; grid-template-columns: 1.15fr .85fr; gap: clamp(2rem, 6vw, 5rem); align-items: center; padding-block: clamp(3rem, 7vw, 6rem); } .hero .motif { aspect-ratio: 1; border-radius: var(--radius); background: var(--panel); }",
  banner: ".hero { position: relative; overflow: hidden; background: var(--panel); padding-block: clamp(4.5rem, 13vw, 10rem); } .hero > div { position: relative; z-index: 1; width: 54%; } .hero .motif { position: absolute; inset: 0 0 0 auto; width: 38%; height: 100%; }",
  editorial: ".hero { padding-block: clamp(3rem, 8vw, 7rem) 3rem; border-bottom: 1px solid var(--line); } .hero h1 { max-width: 16ch; } .hero > div { display: grid; grid-template-columns: 2fr 1fr; gap: 1rem 3rem; align-items: end; } .hero h1 { grid-row: span 2; margin: 0; } .hero .motif { height: 7rem; margin-top: 3rem; } .hero .button { justify-self: start; }",
  stack: ".hero { text-align: center; padding-block: clamp(3.5rem, 9vw, 7rem) 0; } .hero > div { max-width: 48rem; margin: 0 auto 3rem; } .hero p { margin-inline: auto; } .hero .motif { height: clamp(8rem, 22vw, 16rem); border-radius: var(--radius) var(--radius) 0 0; background: var(--panel); }",
}[h.layout]}
@media (max-width: 760px) {
  .menu { display: block; } nav { display: none; width: 100%; flex-direction: column; align-items: flex-start; } nav.open { display: flex; } header.site { flex-wrap: wrap; }
  .hero, .list li, .editorial .hero > div { grid-template-columns: 1fr; } .banner .hero > div { width: auto; } .banner .motif { opacity: .16; width: 100%; } .split .motif { aspect-ratio: 2; }
}
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
`;

export const templateList = () => T.map(({ id, name, category, theme, tagline }) => ({ id, name, category, tagline, colors: [theme.bg, theme.panel, theme.accent, theme.ink] }));

export function websiteTemplate(id: string, name: string): Write[] | null {
  const found = T.find((x) => x.id === id);
  if (!found) return null;
  // "[Company name]" and the like are already known: they are the project's name.
  const t = JSON.parse(JSON.stringify(found).replace(/\[[A-Z][a-z]+ name\]/g, () => JSON.stringify(name).slice(1, -1))) as Template;
  const field = ([n, label, type = "text"]: [string, string, string?]) => `        <label>${e(label)}<input name="${n}" type="${type}"${n === "name" || n === "email" ? " required" : ""}></label>`;
  return [
    { path: "index.html", content: shell(t, name, name, t.intro, `    <div class="hero">\n      <div>\n        <h1>${e(t.tagline)}</h1>\n        <p class="lead">${e(t.intro)}</p>\n        <a class="button" href="contact.html">${e(t.cta)}</a>\n      </div>\n      ${motif(t.theme.motif)}\n    </div>\n${t.sections.map(section).join("\n")}`) },
    { path: "about.html", content: shell(t, name, `About - ${name}`, t.about.text[0], `    <section>\n      <h1>${e(t.about.title)}</h1>\n${t.about.text.map((p) => `      <p class="lead">${e(p)}</p>`).join("\n")}\n      <a class="button" href="contact.html">${e(t.cta)}</a>\n    </section>`) },
    { path: "contact.html", content: shell(t, name, `${t.contact.title} - ${name}`, t.contact.text, `    <section>\n      <h1>${e(t.contact.title)}</h1>\n      <p class="lead">${e(t.contact.text)}</p>\n      <form method="post" action="/__forms/contact">\n${([["name", "Name"], ["email", "Email", "email"], ["phone", "Phone", "tel"], ...(t.contact.fields ?? [])] as [string, string, string?][]).map(field).join("\n")}\n        <label>Message<textarea name="message" rows="5"></textarea></label>\n        <button type="submit">Send</button>\n      </form>\n    </section>`) },
    { path: "css/style.css", content: css(t.theme) },
    { path: "js/main.js", content: `const menu = document.querySelector(".menu");\nconst nav = document.getElementById("nav");\nmenu.addEventListener("click", () => {\n  const open = nav.classList.toggle("open");\n  menu.setAttribute("aria-expanded", String(open));\n});\nnav.addEventListener("click", (event) => {\n  if (event.target.closest("a")) { nav.classList.remove("open"); menu.setAttribute("aria-expanded", "false"); }\n});\n` },
  ];
}

export function appStarter(name: string): Write[] {
  const root = join(process.cwd(), "starters/fullstack"), out: Write[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(join(root, dir))) {
      const p = dir ? `${dir}/${f}` : f;
      if (["node_modules", "dist"].includes(f)) continue;
      if (statSync(join(root, p)).isDirectory()) walk(p);
      else {
        let c = readFileSync(join(root, p), "utf8");
        if (["client/index.html", "client/src/App.jsx", "README.md"].includes(p)) c = c.replaceAll("My application", p.endsWith(".jsx") ? name.replace(/[<>{}&"'\\]/g, "") : e(name));
        out.push({ path: p, content: c });
      }
    }
  };
  walk("");
  return out;
}
export const APP_NOTES = `Stack: Node 22, Express 5 (server/), React 19 with Vite (client/), PostgreSQL (migrations/*.sql, run once each at startup). Plain JavaScript modules.
server/auth.js: register, login, sessions, roles admin/staff/member; allow("admin") guards a route. The first account is the admin.
server/records.js: example module with create/read/update/delete, search, filter, report, CSV, file attachments, notifications. Rename or copy it for real modules, and remove what the application does not need.
server/http.js: HttpError and input helpers. client/src/api.js: api() and useLoad(). client/src/App.jsx: pages and navigation.
test/app.test.js: API tests on a separate test database. Add to it for each new rule.`;
