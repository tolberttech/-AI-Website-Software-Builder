import Link from "next/link";

export function Brand({ href = "/", light = false }: { href?: string; light?: boolean }) {
  return (
    <Link href={href} className={`flex items-center gap-2.5 font-display text-[1.05rem] font-bold tracking-tight ${light ? "text-white" : ""}`}>
      <span aria-hidden className="grid size-7 grid-cols-2 gap-[3px] rounded-md bg-primary p-[5px]"><i className="bg-gold" /><i className="bg-white/90" /><i className="bg-white/90" /><i className="bg-clay" /></span>
      <span>AI Builder Africa</span>
    </Link>
  );
}
export const Weave = ({ className = "" }) => <div aria-hidden className={`weave h-2 ${className}`} />;
