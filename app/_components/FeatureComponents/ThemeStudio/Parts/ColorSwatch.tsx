"use client";

import { useEffect, useState } from "react";
import { cn } from "@/app/_utils/global-utils";
import { toTriplet, tripletToHex } from "@/app/_utils/theme-colors";

const COMPLETE = /^#?[0-9a-f]{6}$|^(rgb\()?\d{1,3}[\s,]+\d{1,3}[\s,]+\d{1,3}\)?$/i;

interface ColorSwatchProps {
  id: string;
  label: string;
  value: string;
  onChange: (triplet: string) => void;
  size?: "sm" | "lg";
  withHex?: boolean;
}

export const ColorSwatch = ({ id, label, value, onChange, size = "sm", withHex = true }: ColorSwatchProps) => {
  const hex = tripletToHex(value);
  const [typed, setTyped] = useState(hex);

  useEffect(() => setTyped(hex), [hex]);

  const commit = (next: string) => {
    const triplet = toTriplet(next);
    if (triplet) onChange(triplet);
  };

  const type = (next: string) => {
    setTyped(next);
    if (COMPLETE.test(next.trim())) commit(next);
  };

  const settle = () => {
    commit(typed);
    setTyped(hex);
  };

  return (
    <div className="flex items-center gap-2">
      <label
        className={cn(
          "relative shrink-0 cursor-pointer rounded-jotty border border-border shadow-sm transition-transform hover:scale-105 focus-within:ring-2 focus-within:ring-ring",
          size === "lg" ? "h-11 w-11" : "h-7 w-7",
        )}
        style={{ backgroundColor: `rgb(${value})` }}
        title={label}
      >
        <input
          type="color"
          value={hex}
          onChange={(event) => commit(event.target.value)}
          aria-label={label}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      {withHex && (
        <input
          id={id}
          type="text"
          value={typed}
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          onChange={(event) => type(event.target.value)}
          onBlur={settle}
          onKeyDown={(event) => event.key === "Enter" && settle()}
          className={cn(
            "w-[5.75rem] rounded-jotty border border-input bg-background px-2 py-1 font-mono text-md lg:text-xs uppercase",
            "focus:outline-none focus:ring-1 focus:ring-ring",
            !toTriplet(typed) && "border-destructive",
          )}
        />
      )}
    </div>
  );
};
