import { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Mail, CheckCircle2, RefreshCw } from "lucide-react";
import anotherCertifyiedLogo from "@/assets/another_certifyied_logo.png";
import { toast } from "sonner";
import { UserRole } from "@/config/rolesConfig";

export default function CertLogin() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [devMagicLink, setDevMagicLink] = useState<string | null>(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(
    import.meta.env.VITE_TURNSTILE_SITE_KEY || null
  );
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  const apiUrl = import.meta.env.VITE_BLOG_API_URL || "https://bloggfeature.certifyied.workers.dev/adminApiBlog";

  // Fetch Turnstile public config from backend if not provided via env
  useEffect(() => {
    if (turnstileSiteKey) return;
    fetch(`${apiUrl}/auth/turnstile-config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.enabled && cfg?.siteKey) {
          setTurnstileSiteKey(cfg.siteKey);
        }
      })
      .catch(() => {});
  }, [apiUrl, turnstileSiteKey]);

  // Render Cloudflare Turnstile (interaction-only: invisible unless suspicious)
  useEffect(() => {
    if (!turnstileSiteKey || !turnstileContainerRef.current) return;

    const renderWidget = () => {
      const ts = (window as any).turnstile;
      if (!ts || !turnstileContainerRef.current) return;
      if (turnstileWidgetIdRef.current) {
        try { ts.remove(turnstileWidgetIdRef.current); } catch {}
      }
      turnstileWidgetIdRef.current = ts.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        appearance: "interaction-only",
        theme: "light",
        callback: (token: string) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(null),
        "error-callback": () => setTurnstileToken(null),
      });
    };

    if ((window as any).turnstile) {
      renderWidget();
      return;
    }

    const existingScript = document.querySelector('script[src*="challenges.cloudflare.com/turnstile"]');
    if (existingScript) {
      existingScript.addEventListener("load", renderWidget);
      return () => existingScript.removeEventListener("load", renderWidget);
    }

    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = renderWidget;
    document.head.appendChild(script);

    return () => {
      if (turnstileWidgetIdRef.current && (window as any).turnstile) {
        try { (window as any).turnstile.remove(turnstileWidgetIdRef.current); } catch {}
      }
    };
  }, [turnstileSiteKey]);

  // 1. Auto-verify magic link from URL parameters OR check existing active session
  useEffect(() => {
    const magicTokenParam = searchParams.get("magic_token");

    if (magicTokenParam) {
      setIsVerifying(true);
      verifyMagicToken(magicTokenParam);
      return;
    }

    const existingToken = localStorage.getItem("blogToken") || localStorage.getItem("certToken");
    if (existingToken) {
      navigate("/dashboard");
    }

    const allowedOrigins = new Set([
      window.location.origin,
      "https://www.certifyied.com",
      "https://certifyied.com",
      "https://www.reviewmanager.in",
      "https://reviewmanager.in",
      "https://bloggfeature.certifyied.workers.dev",
    ]);

    const handleMessage = (event: MessageEvent) => {
      if (!allowedOrigins.has(event.origin)) return;
      if (event.data && event.data.type === "AUTH_TOKEN" && typeof event.data.token === "string") {
        const token = event.data.token;
        const role = event.data.role || "admin";
        
        localStorage.setItem("blogToken", token);
        localStorage.setItem("certToken", token);
        localStorage.setItem("userRole", role);
        toast.success(`Authenticated as ${String(role).toUpperCase()}`);
        navigate("/dashboard");
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [searchParams, navigate]);

  // Verify Magic Token via Backend Worker
  const verifyMagicToken = async (token: string) => {
    try {
      const res = await fetch(`${apiUrl}/auth/verify-magic-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const data = await res.json();

      if (res.ok && data.token) {
        let role: UserRole = "admin";
        try {
          const payload = JSON.parse(atob(data.token.split(".")[1]));
          if (payload.role) role = payload.role === "sales" ? "sales" : "admin";
          if (payload.email) localStorage.setItem("userEmail", payload.email);
        } catch { /* fallback */ }

        localStorage.setItem("blogToken", data.token);
        localStorage.setItem("certToken", data.token);
        localStorage.setItem("auth_token", data.token);
        localStorage.setItem("userRole", role);

        toast.success("Magic Link verified successfully!");
        navigate("/dashboard");
      } else {
        toast.error(data.error || "Invalid or expired magic token.");
        setIsVerifying(false);
      }
    } catch (err: any) {
      toast.error(`Verification error: ${err.message}`);
      setIsVerifying(false);
    }
  };

  // Send Magic Link via Backend Worker Resend API
  const handleSendMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setDevMagicLink(null);

    const activeEmail = email.trim().toLowerCase();
    if (!activeEmail) {
      toast.error("Please enter your email address.");
      setIsSubmitting(false);
      return;
    }
    const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
    const redirectUrl = `${currentOrigin}/certlogin`;

    try {
      const res = await fetch(`${apiUrl}/auth/send-magic-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          email: activeEmail, 
          redirectUrl, 
          portalType: "certlogin",
          turnstileToken: turnstileToken || undefined,
        }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        toast.success(data.message || "Magic Link sent to your email!");

        if (
          typeof data.devMagicLink === "string" &&
          (data.devMagicLink.startsWith("https://") || data.devMagicLink.startsWith("http://localhost"))
        ) {
          setDevMagicLink(data.devMagicLink);
        }
      } else {
        toast.error(data.error || "Unauthorized email address or login failed.");
        if (turnstileWidgetIdRef.current && (window as any).turnstile) {
          try { (window as any).turnstile.reset(turnstileWidgetIdRef.current); } catch {}
          setTurnstileToken(null);
        }
      }
    } catch (err: any) {
      toast.error(`Login error: ${err?.message || "Unable to reach authentication server."}`);
      if (turnstileWidgetIdRef.current && (window as any).turnstile) {
        try { (window as any).turnstile.reset(turnstileWidgetIdRef.current); } catch {}
        setTurnstileToken(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isVerifying) {
    return (
      <div className="w-full h-screen bg-slate-50 flex items-center justify-center font-sans text-slate-900 p-4">
        <div className="flex flex-col items-center space-y-3 bg-white p-8 rounded-md border border-slate-300 shadow-xl">
          <RefreshCw className="w-8 h-8 text-[#009e60] animate-spin" />
          <span className="text-sm font-semibold text-slate-800">Verifying Magic Link...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-screen bg-slate-50 flex items-center justify-center font-sans text-slate-900 p-4 relative overflow-hidden">
      {/* ── Soft Matrix Grid Background ────────────────────────────────────── */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#e2e8f0_1px,transparent_1px),linear-gradient(to_bottom,#e2e8f0_1px,transparent_1px)] bg-[size:3.5rem_3.5rem] opacity-50 pointer-events-none" />

      {/* ── Boxy Card Container ────────────────────────────────────────────── */}
      <div className="w-full max-w-md bg-white border border-slate-300 rounded-md shadow-2xl z-10 flex flex-col overflow-hidden">
        
        {/* End-to-End Green Logo Strip */}
        <div className="w-full bg-[#009e60] py-5 px-6 flex items-center justify-center">
          <img 
            src={anotherCertifyiedLogo} 
            alt="Certifyied" 
            className="h-8 sm:h-9 w-auto object-contain brightness-0 invert" 
          />
        </div>

        {/* Card Body */}
        <div className="p-8 space-y-6">
          <form onSubmit={handleSendMagicLink} className="space-y-5">
            <div className="space-y-1.5">
              <input
                id="email"
                type="email"
                placeholder="Enter your email address..."
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full px-4 py-3 rounded-md bg-slate-50 border border-slate-300 text-slate-900 text-sm font-medium placeholder:text-slate-400 focus:outline-none focus:border-[#009e60] focus:bg-white transition-colors"
              />
            </div>

            {/* Cloudflare Turnstile (invisible unless suspicious) */}
            {turnstileSiteKey && (
              <div ref={turnstileContainerRef} className="flex justify-center" />
            )}

            {/* Outline Only Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 px-6 bg-transparent border-2 border-[#009e60] text-[#009e60] hover:bg-[#009e60] hover:text-white text-sm font-bold rounded-md transition-all flex items-center justify-center gap-2 focus:outline-none cursor-pointer disabled:opacity-50"
            >
              <span>{isSubmitting ? "Sending Magic Link..." : "Sign In"}</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </button>
          </form>

          {/* Dev Mode Instant Magic Link Launcher */}
          {devMagicLink && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Magic Link Generated</span>
              </div>
              <a
                href={devMagicLink}
                className="block text-center w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded transition-colors"
              >
                Click to Complete Sign In
              </a>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
