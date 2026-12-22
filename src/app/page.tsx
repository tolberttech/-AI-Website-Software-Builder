import Image from "next/image";
import Link from "next/link";
import { Brand, Weave } from "@/components/brand";
import { Pricing } from "@/components/pricing";
import { PromptStart } from "@/components/prompt-start";
import { Button } from "@/components/ui/button";

const STEPS = [
  ["Plan", "A project manager agent reads your request, asks only what it must, and picks the specialists the job needs."],
  ["Build", "Designers, developers and a database engineer write real source files. You can read and edit every one."],
  ["Check", "Applications are installed, built, tested and started in an isolated sandbox. Failures go back for repair."],
  ["Publish", "Put a website online in one step, or send your project to Vercel, Netlify or GitHub."],
];
const SHOTS = ["ngo", "restaurant", "school", "portfolio", "hospital", "shop"];
const NAMES: Record<string, string> = { ngo: "NGO", restaurant: "Restaurant", school: "School", portfolio: "Portfolio", hospital: "Clinic", shop: "Shop" };

export default function Home() {
  return (
    <>
      <header className="bg-night text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5">
          <Brand light />
          <nav aria-label="Main" className="flex items-center gap-1 text-sm">
            <a href="#templates" className="hidden px-3 py-2 sm:block">Templates</a><a href="#pricing" className="hidden px-3 py-2 sm:block">Pricing</a>
            <Link href="/login" className="px-3 py-2">Sign in</Link>
          </nav>
        </div>
        <div className="mx-auto max-w-3xl px-5 pt-14 pb-20 sm:pt-20 sm:pb-28">
          <h1 className="text-4xl leading-[1.05] font-bold tracking-tight sm:text-6xl">Say what you need. Get software that works.</h1>
          <p className="mt-5 max-w-xl text-lg text-white/75">Websites and full applications for businesses, schools, clinics and organisations across Africa, built from a description in your own words.</p>
          <div className="mt-9"><PromptStart /></div>
        </div>
        <Weave className="h-4" />
      </header>
      <main>
        <section className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="max-w-xl text-3xl font-bold tracking-tight sm:text-4xl">A development team, not a mockup generator</h2>
          <ol className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map(([t, d], i) => <li key={t} className="border-t-2 border-primary pt-4"><h3 className="text-xl font-semibold">{i + 1}. {t}</h3><p className="mt-2 text-muted-foreground">{d}</p></li>)}</ol>
        </section>
        <section id="templates" className="bg-secondary/60 py-20">
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Start from a template if you like</h2>
            <p className="mt-3 max-w-xl text-muted-foreground">Fifteen complete websites with working menus and contact forms. Change anything by clicking it or by asking.</p>
            <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{SHOTS.map((s) => <li key={s}><Image src={`/templates/${s}.webp`} alt={`${NAMES[s]} website template`} width={960} height={640} className="rounded-lg border bg-card" /><p className="mt-2 font-medium">{NAMES[s]}</p></li>)}</ul>
          </div>
        </section>
        <section className="mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-2">
          <div><h2 className="text-3xl font-bold tracking-tight">Your project stays yours</h2><p className="mt-3 max-w-md text-muted-foreground">Download the source or push it to your own GitHub repository. Generated projects use common tools, so any developer can take over.</p></div>
          <dl className="grid gap-6">
            <div><dt className="font-semibold">Honest results</dt><dd className="text-muted-foreground">“Passed” means the build and tests ran and passed. If something fails or was not tested, you are told.</dd></div>
            <div><dt className="font-semibold">Isolated by design</dt><dd className="text-muted-foreground">Every application runs in its own sandbox with its own database, away from other customers.</dd></div>
            <div><dt className="font-semibold">Undo everything</dt><dd className="text-muted-foreground">Every change is recorded, whether you made it or the AI did.</dd></div>
          </dl>
        </section>
        <section id="pricing" className="border-t bg-card py-20"><div className="mx-auto max-w-6xl px-5"><h2 className="mb-8 text-3xl font-bold tracking-tight sm:text-4xl">Pricing</h2><Pricing /></div></section>
      </main>
      <footer className="bg-night text-white"><Weave /><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-10 text-sm text-white/70"><Brand light /><p>Operated by Tolbert Innovation Hub (TIH)</p><Button variant="secondary" asChild><Link href="/register">Create an account</Link></Button></div></footer>
    </>
  );
}
