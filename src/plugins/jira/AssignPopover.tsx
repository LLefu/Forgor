import { useEffect, useState, type ReactNode } from "react";
import { Check, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Avatar } from "@/components/Compose";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { JiraIssue, JiraUser } from "@/lib/jira";
import { searchUsers } from "./state";

/** One choice in a picker (assignee, priority, sprint). */
export function PickItem({ children, selected, onClick }: { children: ReactNode; selected?: boolean; onClick: () => void }) {
  return (
    <li>
      <button className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted" onClick={onClick}>
        {children}
        {selected && <Check className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
      </button>
    </li>
  );
}

/**
 * Who should have the ticket: a search over the people Jira lets you assign
 * it to, plus Unassigned. `children` is the button that opens it (the ticket
 * page's assignee field, an avatar on the board).
 */
export function AssignPopover({ issue, onAssign, children }: { issue: Pick<JiraIssue, "key" | "site" | "assigneeId">; onAssign: (who: JiraUser | null) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: people = [], isLoading } = useQuery({
    queryKey: ["jira", "assignable", issue.site, issue.key, query],
    enabled: open,
    staleTime: 60_000,
    queryFn: () => searchUsers(issue, query, "assign"),
  });
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  const pick = (who: JiraUser | null) => {
    setOpen(false);
    if ((who?.accountId ?? null) !== issue.assigneeId) onAssign(who);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-64 p-1" data-testid="issue-assignee-picker" onClick={(e) => e.stopPropagation()}>
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" className="h-8 pl-7" aria-label="Search people" />
        </div>
        <ul className="max-h-64 overflow-y-auto text-sm">
          <PickItem onClick={() => pick(null)} selected={!issue.assigneeId}>
            <span className="text-muted-foreground">Unassigned</span>
          </PickItem>
          {isLoading && <li className="px-2 py-1.5 text-muted-foreground">Searching…</li>}
          {people.map((p) => (
            <PickItem key={p.accountId} onClick={() => pick(p)} selected={p.accountId === issue.assigneeId}>
              <Avatar name={p.displayName} src={p.avatar} size={20} /> <span className="truncate">{p.displayName}</span>
            </PickItem>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
