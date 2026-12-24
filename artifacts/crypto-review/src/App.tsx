import { lazy, Suspense, useEffect, useMemo } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useGlobalJsonLd } from "@/hooks/usePageMeta";
import { globalSiteSchema } from "@/lib/schemaBuilder";
import { trackPageview } from "@/lib/analytics";
import AnalyticsChoice from "@/components/AnalyticsChoice";
import { registerWebMcpTools } from "@/lib/webmcp";

// Route components are code-split with React.lazy so each route ships its own
// chunk instead of one site-wide application bundle (Task #44). The app is
// SSR-prerendered (crawler-visible HTML lives in #root before hydration) and
// the client mounts via createRoot, so on-demand route loading does not affect
// indexed content — it only trims what each visitor downloads per route.
const HomePage = lazy(() => import("@/pages/HomePage"));
const ReviewPage = lazy(() => import("@/pages/ReviewPage"));
const ReportPage = lazy(() => import("@/pages/ReportPage"));
const AboutPage = lazy(() => import("@/pages/AboutPage"));
const PrivacyPage = lazy(() => import("@/pages/PrivacyPage"));
const TermsPage = lazy(() => import("@/pages/TermsPage"));
const RecoveryPage = lazy(() => import("@/pages/RecoveryPage"));
const InvestigationsPage = lazy(() => import("@/pages/InvestigationsPage"));
const BlogPage = lazy(() => import("@/pages/BlogPage"));
const BlogPostPage = lazy(() => import("@/pages/BlogPostPage"));
const MethodologyPage = lazy(() => import("@/pages/MethodologyPage"));
const AiDisclosurePage = lazy(() => import("@/pages/AiDisclosurePage"));
const AuthorPage = lazy(() => import("@/pages/AuthorPage"));
const NotFound = lazy(() => import("@/pages/not-found"));

const queryClient = new QueryClient();

// Suspense fallback while a route chunk loads. Matches the SSR shell's dark
// slate background so the swap from prerendered HTML to the React tree does not
// flash white; intentionally minimal (no spinner) to avoid layout shift.
function RouteFallback() {
  return <div className="min-h-screen bg-background" aria-hidden="true" />;
}

function Router() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Switch>
        <Route path="/" component={() => <HomePage />} />
        <Route path="/investigations" component={() => <InvestigationsPage />} />
        <Route path="/review/:slug" component={() => <ReviewPage />} />
        {/*
          Locale-prefixed review routes. URL segment is lowercase
          (`/pt-br/review/...`) but the DB and BCP-47 canonical form for the
          Portuguese (Brazil) locale is `pt-BR` — the component normalises
          the URL segment to canonical case before fetching. Unsupported
          locales are caught by validation inside ReviewPage and fall
          through to the NotFound render.
        */}
        <Route path="/:locale/review/:slug" component={() => <ReviewPage />} />
        <Route path="/blog" component={() => <BlogPage />} />
        <Route path="/blog/:slug" component={() => <BlogPostPage />} />
        <Route path="/report" component={() => <ReportPage />} />
        <Route path="/about" component={() => <AboutPage />} />
        <Route path="/author/:slug" component={() => <AuthorPage />} />
        <Route path="/privacy" component={() => <PrivacyPage />} />
        <Route path="/terms" component={() => <TermsPage />} />
        <Route path="/methodology" component={() => <MethodologyPage />} />
        <Route path="/ai-disclosure" component={() => <AiDisclosurePage />} />
        <Route path="/recovery" component={() => <RecoveryPage />} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function GlobalSchema() {
  const schema = useMemo(() => globalSiteSchema(), []);
  useGlobalJsonLd(schema);
  return null;
}

// Fires a GA4 page_view on every wouter route change (and the initial load —
// automatic page_view is disabled in initAnalytics to avoid double-counting).
// Must render inside <WouterRouter> so useLocation subscribes to navigation.
function AnalyticsTracker() {
  const [location] = useLocation();
  useEffect(() => {
    trackPageview();
  }, [location]);
  return null;
}

// WebMCP (https://webmachinelearning.github.io/webmcp/): advertises the site's
// public read APIs as callable tools to agent-enabled browsers. Feature-detected
// and read-only; a no-op everywhere the API is absent, including during SSR.
function WebMcpTools() {
  useEffect(() => {
    registerWebMcpTools();
  }, []);
  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <GlobalSchema />
        <WebMcpTools />
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AnalyticsTracker />
          <Router />
        </WouterRouter>
        <AnalyticsChoice />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
