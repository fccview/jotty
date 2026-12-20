import { ReactNode } from "react";
import { cn } from "@/app/_utils/global-utils";

interface StatCardProps {
  title: string;
  value: number | string;
  icon: ReactNode;
  onClick?: () => void;
  active?: boolean;
}

export const StatCard = ({
  title,
  value,
  icon,
  onClick,
  active = false,
}: StatCardProps) => {
  const content = (
    <div className="flex items-center justify-start gap-4">
      <div className="p-2 bg-secondary rounded-jotty">{icon}</div>
      <div className="jotty-stat-card-content">
        <p className="text-md lg:text-sm font-medium text-muted-foreground">{title}</p>
        <p className="text-2xl font-bold text-foreground">{value}</p>
      </div>
    </div>
  );

  const baseClasses = cn(
    "jotty-stat-card px-2 py-4 lg:px-4 rounded-jotty border border-border bg-card",
    onClick &&
      "w-full cursor-pointer text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active && "border-primary bg-primary/5 ring-1 ring-primary/20",
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={baseClasses}
      >
        {content}
      </button>
    );
  }

  return <div className={baseClasses}>{content}</div>;
};
