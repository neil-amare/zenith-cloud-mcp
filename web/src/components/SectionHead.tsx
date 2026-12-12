import * as React from "react";

export function SectionHead({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-[64ch] flex-col gap-1">
        <h2 className="text-base leading-6 font-semibold tracking-[-0.011em] text-zinc-950">{title}</h2>
        <p className="text-sm leading-[22px] text-zinc-500">{children}</p>
      </div>
      {aside}
    </div>
  );
}
