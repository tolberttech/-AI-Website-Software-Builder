"use client";
import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

const IDEAS = ["Build a professional NGO website", "Create a school management system", "Build a hotel booking system", "Create a recruitment platform"];
export const DRAFT_KEY = "aib-draft";

/** The prompt box on the landing page. The text is kept in this browser until the visitor signs in. */
export function PromptStart() {
  const [text, setText] = useState(""), router = useRouter();
  const go = (t: string) => { sessionStorage.setItem(DRAFT_KEY, t); router.push("/dashboard?new=1"); };
  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) go(text.trim()); }} className="rounded-xl bg-white p-3 text-foreground shadow-[0_24px_60px_-20px_rgba(0,0,0,.6)]">
        <label htmlFor="idea" className="sr-only">What do you want to build?</label>
        <textarea id="idea" rows={3} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} placeholder="What do you want to build? Say who it is for and what people should be able to do." className="block w-full resize-none bg-transparent p-2 text-lg outline-none placeholder:text-muted-foreground" />
        <div className="flex justify-end"><Button size="lg" disabled={!text.trim()}>Start building<ArrowRight /></Button></div>
      </form>
      <div className="mt-4 flex flex-wrap gap-2">{IDEAS.map((i) => <button key={i} onClick={() => setText(i)} className="rounded-full border border-white/25 px-3.5 py-1.5 text-sm text-white/90 hover:bg-white/10">{i}</button>)}</div>
    </div>
  );
}
