import posthog from "posthog-js";

const POSTHOG_KEY =
  (import.meta.env.VITE_POSTHOG_KEY as string | undefined) ||
  "phc_pFP7Z9pFq8BByU3FrWoQmUqwMNSGY8cwbUddLhKmPE9L";
const POSTHOG_HOST =
  (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || "https://us.i.posthog.com";

let initialized = false;

export function initPostHog() {
  if (typeof window === "undefined" || initialized || !POSTHOG_KEY) return;

  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    person_profiles: "identified_only",
    capture_pageview: false, // Tracked manually on TanStack Router navigation
    capture_pageleave: true,
    autocapture: true,
    session_recording: {
      maskAllInputs: true,
    },
  });

  initialized = true;
}

export function capturePageview(url: string) {
  if (typeof window === "undefined" || !initialized) return;
  posthog.capture("$pageview", { $current_url: url });
}

export function identifyUser(userId: string, traits?: Record<string, unknown>) {
  if (typeof window === "undefined" || !initialized) return;
  posthog.identify(userId, traits);
}

export function resetUser() {
  if (typeof window === "undefined" || !initialized) return;
  posthog.reset();
}

export function trackEvent(event: string, properties?: Record<string, unknown>) {
  if (typeof window === "undefined" || !initialized) return;
  posthog.capture(event, properties);
}

export { posthog };
