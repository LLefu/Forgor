import { useEffect, useState } from "react";
import { Check, Link } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { showError } from "@/components/Toasts";

/** How long the check mark and "Copied" stay. */
const COPIED_MS = 1500;

/** A small icon button that copies `url` (a ticket's or pull request's web address): "Copied" briefly after. */
export function CopyLinkButton({ url, testId = "copy-link" }: { url: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () =>
    navigator.clipboard
      .writeText(url)
      .then(() => setCopied(true))
      .catch((e) => showError(e, "Couldn't copy the link"));
  return (
    <Tooltip content={copied ? "Copied" : "Copy link"}>
      <Button size="icon" variant="ghost" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy link"} data-testid={testId} data-copied={copied || undefined}>
        {copied ? <Check className="text-success" /> : <Link />}
      </Button>
    </Tooltip>
  );
}
