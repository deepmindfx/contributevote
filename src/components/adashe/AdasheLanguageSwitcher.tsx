import { Check, ChevronDown, Globe } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ADASHE_LANGUAGES,
  getAdasheLanguageMeta,
  type AdasheLanguageCode,
} from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface AdasheLanguageSwitcherProps {
  lang: AdasheLanguageCode;
  onChange: (lang: AdasheLanguageCode) => void;
  variant?: "hero" | "surface";
  className?: string;
}

export function AdasheLanguageSwitcher({
  lang,
  onChange,
  variant = "surface",
  className,
}: AdasheLanguageSwitcherProps) {
  const current = getAdasheLanguageMeta(lang);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Switch Adashe language (current: ${current.nativeName})`}
          className={cn(
            "cp-tactile-press inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            variant === "hero"
              ? "border border-white/20 bg-white/12 text-white hover:bg-white/20"
              : "border border-border bg-card text-foreground shadow-xs hover:border-primary/40 hover:bg-accent/50",
            className
          )}
        >
          <Globe className="h-3.5 w-3.5 shrink-0 opacity-85" aria-hidden="true" />
          <span className="sm:hidden">{current.shortBadge}</span>
          <span className="hidden max-w-[7.5rem] truncate sm:inline">
            {current.nativeName} · {current.culturalTerm.split(" / ")[0]}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-1.5">
        <DropdownMenuLabel className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          Culture &amp; Language
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {ADASHE_LANGUAGES.map((item) => {
          const selected = item.code === lang;
          return (
            <DropdownMenuItem
              key={item.code}
              onClick={() => {
                triggerHaptic("tap");
                onChange(item.code);
              }}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2",
                selected && "bg-primary/10 text-primary"
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-extrabold text-foreground">
                    {item.nativeName}
                  </span>
                  <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                    {item.culturalTerm}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                  {item.regionTag}
                </p>
              </div>
              {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
