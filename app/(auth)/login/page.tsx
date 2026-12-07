"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import * as z from "zod"
import { toast } from "sonner"
import { 
  ArrowRight,
  Building2,
  Calculator,
  Eye,
  EyeOff,
  Loader2,
  Sparkles,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PendingInvitations, type OfferedInvitation } from "@/components/auth/pending-invitations"
import { useLocale } from "@/components/providers/locale-provider"
import { createI18nKey as i18nKey, resolveTranslatedText, translate } from "@/lib/i18n/messages"
import { cn } from "@/lib/utils"
import { resetAuthMeCache } from "@/hooks/useAuthMe";

const loginSchema = z.object({
  email: z.string().email(i18nKey('validation.enterValidBusinessEmail')),
  password: z.string().min(1, i18nKey('validation.passwordRequiredForAccountAccess')),
})

type LoginValues = z.infer<typeof loginSchema>

const loginMessages = {
  en: {
    heading: "Welcome Back",
    subtitle: "Sign in to your workspace.",
    emailLabel: "Email Address",
    passwordLabel: "Password",
    forgotPassword: "Forgot password?",
    loginButton: "Login",
    actionsHeading: "Choose how you want to continue",
    signupDescription: "Create your company workspace — free trial, no credit card.",
    signupCta: "Start a free trial",
    workspaceDescription: "You received a workspace setup code from ROBY HUB.",
    workspaceCta: "I have a setup code",
    accountantDescription: "Use the dedicated external accountant access.",
    accountantCta: "Accountant Portal",
    toastLoginSuccess: "Login successful! Redirecting to dashboard...",
    toastLoginFailed: "Login failed. Please check your credentials and try again.",
    toastLoginError: "An error occurred during login. Please try again.",
  },
  fr: {
    heading: "Bon retour",
    subtitle: "Connectez-vous \u00e0 votre espace.",
    emailLabel: "Adresse e-mail",
    passwordLabel: "Mot de passe",
    forgotPassword: "Mot de passe oubli\u00e9\u00a0?",
    loginButton: "Connexion",
    actionsHeading: "Choisissez comment continuer",
    signupDescription: "Créez l'espace de votre entreprise — essai gratuit, sans carte bancaire.",
    signupCta: "Commencer l'essai gratuit",
    workspaceDescription: "Vous avez reçu un code de création d'espace de ROBY HUB.",
    workspaceCta: "J'ai un code de création",
    accountantDescription: "Utilisez l'accès dédié aux comptables externes.",
    accountantCta: "Portail comptable",
    toastLoginSuccess: "Connexion r\u00e9ussie\u00a0! Redirection vers le tableau de bord...",
    toastLoginFailed: "\u00c9chec de la connexion. Veuillez v\u00e9rifier vos identifiants et r\u00e9essayer.",
    toastLoginError: "Une erreur s'est produite lors de la connexion. Veuillez r\u00e9essayer.",
  },
} as const

export default function LoginPage() {
  const router = useRouter()
  const { locale } = useLocale()
  const t = loginMessages[locale]
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  // Right password, no company yet, invitations waiting: the credentials are sent again with the one to join.
  const [offer, setOffer] = useState<{ credentials: LoginValues; invitations: OfferedInvitation[] } | null>(null)
  const [joiningId, setJoiningId] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
  })

  async function signIn(data: LoginValues & { joinInvitationId?: string }) {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    })
    const result = await response.json()
    if(result.success){
      await resetAuthMeCache()
      toast.success(resolveTranslatedText(locale, result.message, t.toastLoginSuccess))
      router.push(result.isOnboardingComplete ? "/dashboard" : "/onboarding")
      return
    }
    if (Array.isArray(result.invitations) && result.invitations.length > 0) {
      setOffer({ credentials: { email: data.email, password: data.password }, invitations: result.invitations })
      return
    }
    toast.error(resolveTranslatedText(locale, result.message, t.toastLoginFailed))
  }

  async function onSubmit(data: LoginValues) {
    setIsLoading(true)
    setOffer(null)
    try{
      await signIn(data)
    }
    catch(error){
      toast.error(t.toastLoginError)
      console.error("Login error:", error)
    }
    finally{
      setIsLoading(false)
    }
  }

  async function onJoin(invitationId: string) {
    if (!offer) return
    setJoiningId(invitationId)
    try{
      await signIn({ ...offer.credentials, joinInvitationId: invitationId })
    }
    catch(error){
      toast.error(t.toastLoginError)
      console.error("Join error:", error)
    }
    finally{
      setJoiningId(null)
    }
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-8">
      {/* Heading */}
      <div className="mx-auto max-w-sm space-y-1.5">
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-zinc-900">
          {t.heading}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t.subtitle}
        </p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="mx-auto max-w-sm space-y-4">
        {/* Email */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {t.emailLabel}
          </Label>
          <Input
            id="email"
            type="email"
            placeholder="name@company.com"
            autoComplete="email"
            className={cn(
              "h-11 bg-zinc-50 border-zinc-200 text-zinc-900 rounded-lg focus-visible:ring-2 focus-visible:ring-[#001e3c]/20 focus-visible:border-[#001e3c] transition-all placeholder:text-zinc-300",
              errors.email && "border-red-400 focus-visible:ring-red-200 focus-visible:border-red-400"
            )}
            {...register("email")}
          />
          {errors.email && (
            <p className="text-xs font-medium text-red-600">{resolveTranslatedText(locale, errors.email.message)}</p>
          )}
        </div>

        {/* Password */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password" className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              {t.passwordLabel}
            </Label>
            <Link
              href="/forgot-password"
              className="text-[11px] font-semibold text-[#001e3c] hover:underline underline-offset-4 transition-colors"
            >
              {t.forgotPassword}
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              autoComplete="current-password"
              className={cn(
                "h-11 bg-zinc-50 border-zinc-200 text-zinc-900 rounded-lg focus-visible:ring-2 focus-visible:ring-[#001e3c]/20 focus-visible:border-[#001e3c] transition-all placeholder:text-zinc-300 pr-10",
                errors.password && "border-red-400 focus-visible:ring-red-200 focus-visible:border-red-400"
              )}
              {...register("password")}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 transition-colors"
              aria-label={showPassword ? translate(locale, 'common.hidePassword') : translate(locale, 'common.showPassword')}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {errors.password && (
            <p className="text-xs font-medium text-red-600">{resolveTranslatedText(locale, errors.password.message)}</p>
          )}
        </div>

        <Button
          className="w-full h-11 bg-[#001e3c] hover:bg-[#002b54] text-white rounded-lg text-sm font-semibold transition-all active:scale-[0.98] shadow-sm mt-2"
          type="submit"
          disabled={isLoading}
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <span className="flex items-center gap-2">
              {t.loginButton}
              <ArrowRight className="h-4 w-4" />
            </span>
          )}
        </Button>
      </form>

      {offer ? (
        <div className="mx-auto max-w-sm">
          <PendingInvitations invitations={offer.invitations} joiningId={joiningId} onJoin={onJoin} />
        </div>
      ) : null}

      <div className="mx-auto max-w-sm space-y-3">
        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-zinc-200" />
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
            {t.actionsHeading}
          </p>
          <span className="h-px flex-1 bg-zinc-200" />
        </div>

        <nav className="divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200 bg-white">
          {[
            { href: "/signup", icon: Sparkles, title: t.signupCta, description: t.signupDescription, accent: false },
            { href: "/workspace-setup", icon: Building2, title: t.workspaceCta, description: t.workspaceDescription, accent: false },
            { href: "/accountant-portal/login", icon: Calculator, title: t.accountantCta, description: t.accountantDescription, accent: true },
          ].map(({ href, icon: Icon, title, description, accent }) => (
            <Link
              key={href}
              href={href}
              className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-zinc-50 focus-visible:bg-zinc-50 focus-visible:outline-none"
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg ring-1",
                  accent
                    ? "bg-amber-50 text-amber-700 ring-amber-200"
                    : "bg-[#001e3c]/5 text-[#001e3c] ring-[#001e3c]/10"
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-zinc-900">{title}</span>
                <span className="block text-xs text-zinc-500">{description}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-zinc-300 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-500" />
            </Link>
          ))}
        </nav>
      </div>
    </div>
  )
}
