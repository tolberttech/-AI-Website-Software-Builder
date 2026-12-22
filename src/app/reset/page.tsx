import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "New password" };
export default function Page() { return <Suspense><AuthForm mode="reset" /></Suspense>; }
