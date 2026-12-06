import { useMemo } from "react";
import { basename } from "@/lib/paths";
import type { OverviewAction } from "../types";
import { openProject, projectName, useHubspot } from "./state";

/**
 * The Overview's button for a client: its HubSpot project on the Hubspot page. One per project linked to
 * the client or a folder below it; "Hubspot" when there's one, else named after each project.
 */
export function useHubspotOverviewActions({ folderIds }: { folderIds: string[] }): OverviewAction[] {
  const links = useHubspot((s) => s.links);
  const projects = useHubspot((s) => s.projects);
  const settings = useHubspot((s) => s.settings);
  return useMemo(() => {
    const paths = [...new Set(folderIds.flatMap((id) => links[id] ?? []))];
    return paths.map((path) => {
      const project = projects.find((p) => p.path === path);
      const name = project ? projectName(project, settings) : basename(path);
      return {
        label: paths.length > 1 ? name : "Hubspot",
        title: `Open ${name} in Hubspot`,
        run: () => openProject(path),
      };
    });
  }, [links, projects, settings, folderIds]);
}
