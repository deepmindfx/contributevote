import { useEffect, useMemo, useState } from "react";
import { truncateDescriptionPreview } from "@/lib/groupDescription";
import { cn } from "@/lib/utils";

interface ExpandableDescriptionProps {
  text?: string | null;
  maxChars?: number;
  maxLines?: number;
  className?: string;
  buttonClassName?: string;
}

export function ExpandableDescription({
  text,
  maxChars = 160,
  maxLines = 3,
  className,
  buttonClassName,
}: ExpandableDescriptionProps) {
  const [expanded, setExpanded] = useState(false);

  const { fullText, preview, isTruncated } = useMemo(
    () => truncateDescriptionPreview(text, maxChars, maxLines),
    [text, maxChars, maxLines]
  );

  // Reset expanded state when navigating to a different group description
  useEffect(() => {
    setExpanded(false);
  }, [fullText]);

  if (!fullText) return null;

  return (
    <p className={cn("whitespace-pre-wrap break-words [overflow-wrap:anywhere]", className)}>
      {expanded || !isTruncated ? fullText : preview}
      {isTruncated && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((current) => !current);
          }}
          className={cn(
            "ml-1.5 inline cursor-pointer rounded font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            buttonClassName
          )}
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </p>
  );
}
