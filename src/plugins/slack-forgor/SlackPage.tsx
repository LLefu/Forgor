import { useEffect, useRef } from "react";
import { showError } from "@/components/Toasts";
import { useWebviewPlacement } from "@/components/useWebviewPlacement";
import { isTauri } from "@/platform/env";
import { clickSlackNotification, hideSlackView, placeSlackView } from "@/platform/slackView";
import { takeSlackClick, useSlackNav } from "./state";

/** Slack's own web client, in a webview laid over this page's area. */
export function SlackPage() {
  const ref = useRef<HTMLDivElement>(null);
  useWebviewPlacement(ref, placeSlackView, hideSlackView, "slack");

  // A notification clicked in the history (the plugin's routeParam): Slack
  // opens its conversation. Taken once, so StrictMode's second run does nothing.
  useEffect(() => {
    const hand = () => {
      const click = takeSlackClick();
      if (click) void clickSlackNotification(click.id, click.url).catch(showError);
    };
    hand();
    return useSlackNav.subscribe(hand);
  }, []);

  if (!isTauri())
    return <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">Slack Forgor works in the desktop app.</div>;
  return <div ref={ref} className="h-full min-h-0" data-testid="slack-page" />;
}
