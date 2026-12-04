import { useState } from "react";
import { Boxes, ChevronRight, Plus, X } from "lucide-react";
import type { Folder } from "@/data/types";
import { Section } from "@/features/todos/TodosPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { openPluginSettings } from "../host";
import { linkProject, openProject, projectName, unlinkProject, useHubspot } from "./state";

/** In the folder panel: the HubSpot projects linked to this folder, and linking one from the projects Forgor found. */
export function FolderHubspot({ folder }: { folder: Folder }) {
  const loaded = useHubspot((s) => s.loaded);
  const roots = useHubspot((s) => s.roots);
  const projects = useHubspot((s) => s.projects);
  const links = useHubspot((s) => s.links);
  useHubspot((s) => s.settings);
  const [adding, setAdding] = useState(false);
  const linked = (links[folder.id] ?? []).map((path) => projects.find((p) => p.path === path)).filter((p) => !!p);
  if (loaded && !roots.length)
    return (
      <Section title="HubSpot">
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          <button className="underline underline-offset-2 hover:text-foreground" onClick={() => openPluginSettings("hubspot")}>
            Pick your projects folder
          </button>{" "}
          to link a HubSpot project to this folder.
        </p>
      </Section>
    );
  return (
    <div data-testid="folder-hubspot">
      <Section title="HubSpot">
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5 pt-0.5">
          {linked.map((p) => (
            <span key={p.path} className="inline-flex max-w-full items-center gap-1 rounded border py-0.5 pl-1.5 pr-0.5 text-xs" data-testid="hubspot-project-chip">
              <button className="flex min-w-0 items-center gap-1 hover:underline" onClick={() => openProject(p.path)} title={`Open ${projectName(p)} in Hubspot`}>
                <Boxes className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{projectName(p)}</span>
                <span className="text-muted-foreground">{p.kind === "react" ? "React" : "HubL"}</span>
              </button>
              <Tooltip content="Unlink this project">
                <button className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => void unlinkProject(folder.id, p.path)} aria-label={`Unlink ${projectName(p)}`}>
                  <X className="size-3" />
                </button>
              </Tooltip>
            </span>
          ))}
          {!adding && (
            <Button variant={linked.length ? "ghost" : "outline"} size="sm" className="h-6 px-1.5 text-xs" onClick={() => setAdding(true)} data-testid="hubspot-link-project">
              <Plus /> {linked.length ? "Add project" : "Link a HubSpot project"}
            </Button>
          )}
        </div>
        {adding && <ProjectPicker folder={folder} onDone={() => setAdding(false)} />}
        {!linked.length && !adding && <p className="px-2 text-xs text-muted-foreground">It then shows on the Hubspot page, with its scripts and sites.</p>}
        {linked.length > 0 && (
          <Button variant="ghost" size="sm" className="mt-1 text-xs text-muted-foreground" onClick={() => openProject(linked[0].path)}>
            Open in Hubspot <ChevronRight />
          </Button>
        )}
      </Section>
    </div>
  );
}

/** The projects found in your projects folders; search, pick one. */
function ProjectPicker({ folder, onDone }: { folder: Folder; onDone: () => void }) {
  const [text, setText] = useState("");
  const projects = useHubspot((s) => s.projects);
  const links = useHubspot((s) => s.links);
  const here = new Set(links[folder.id] ?? []);
  const q = text.trim().toLowerCase();
  const matches = projects
    .filter((p) => !here.has(p.path))
    .filter((p) => !q || projectName(p).toLowerCase().includes(q) || p.folder.toLowerCase().includes(q))
    .sort((a, b) => projectName(a).localeCompare(projectName(b)));
  return (
    <div className="px-1 pb-2" data-testid="hubspot-project-picker">
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onDone();
            }
          }}
          placeholder="Search projects"
          aria-label="Search projects"
        />
        <Tooltip content="Cancel (Esc)">
          <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={onDone} aria-label="Cancel">
            <X />
          </Button>
        </Tooltip>
      </div>
      <div className="mt-2 max-h-72 overflow-y-auto">
        {!matches.length ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">{projects.length ? "No project matches that name." : "No HubSpot projects found in your projects folders."}</p>
        ) : (
          matches.map((p) => (
            <button
              key={p.path}
              onClick={() => void linkProject(folder.id, p.path).then(onDone)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-muted"
              data-testid="hubspot-project-option"
              data-project={p.folder}
            >
              <Boxes className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{projectName(p)}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{p.kind === "react" ? "React" : "HubL"}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
