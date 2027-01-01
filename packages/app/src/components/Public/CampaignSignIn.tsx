import { logger } from "@green-goods/shared/modules/app/logger";
import { trackAuthError } from "@green-goods/shared/modules/app/error-categories";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { Button } from "@green-goods/shared/components/Button";
import { useCodeSignIn } from "@green-goods/shared/hooks/auth/useCodeSignIn";
import { useAuth } from "@green-goods/shared/hooks/auth/useAuth";
import { useState } from "react";
import { useIntl } from "react-intl";

export function CampaignSignIn() {
  const auth = useAuth();
  const flow = useCodeSignIn(auth);
  const [emailOpen, setEmailOpen] = useState(false);
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const { formatMessage: t } = useIntl();
  const busy = flow.sending || flow.signingIn || auth.isAuthenticating;
  const code = flow.step === "code";
  async function signIn(name?: string) {
    setFailed(false);
    try {
      await auth.loginWithPasskey(name);
    } catch (error) {
      const source = "CampaignSignIn.passkey";
      const failure = new Error("Campaign passkey sign-in failed");
      if (error instanceof Error || error instanceof DOMException) failure.name = error.name;
      logger.warn(failure.message, { source, errorType: failure.name });
      trackAuthError(failure, { source });
      setFailed(true);
    }
  }
  if (passkeyOpen)
    return (
      <form
        id="campaign-sign-in"
        className="mt-4 grid max-w-sm gap-3 ph-no-capture"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim().length >= 3) void signIn(name.trim());
        }}
      >
        <label className="grid gap-2">
          {t({ id: "app.login.username.label" })}
          <TextInput
            surface="editorial"
            autoComplete="username"
            required
            disabled={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {(failed || auth.error) && <p role="alert">{t({ id: "app.login.error.generic" })}</p>}
        <Button disabled={busy || name.trim().length < 3} type="submit">
          {t({ id: "app.login.button.continuePasskey" })}
        </Button>
        <Button
          type="button"
          emphasis="tertiary"
          disabled={busy}
          onClick={() => {
            setName("");
            setPasskeyOpen(false);
          }}
        >
          {t({ id: "app.common.back" })}
        </Button>
      </form>
    );
  if (emailOpen)
    return (
      <form
        id="campaign-sign-in"
        tabIndex={-1}
        className="mt-4 grid max-w-sm gap-3 ph-no-capture"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void (code ? flow.signIn() : flow.sendCode());
        }}
      >
        <label className="grid gap-2">
          {t({ id: code ? "app.login.code.codeLabel" : "app.login.code.emailLabel" })}
          <TextInput
            surface="editorial"
            key={flow.step}
            required
            disabled={busy}
            type={code ? "text" : "email"}
            autoComplete={code ? "one-time-code" : "email"}
            value={code ? flow.code : flow.email}
            onChange={(event) =>
              code ? flow.setCode(event.target.value) : flow.setEmail(event.target.value)
            }
          />
        </label>
        <p className="type-body">
          {code
            ? t({ id: "app.login.code.sentInfo" }, { email: flow.email })
            : t({ id: "app.login.code.emailInfo" })}
        </p>
        {flow.error && <p role="alert">{flow.error}</p>}
        <Button type="submit" disabled={busy || (code ? flow.code.length < 4 : !flow.emailValid)}>
          {t({ id: code ? "app.login.code.button.signIn" : "app.login.code.button.send" })}
        </Button>
        <Button
          type="button"
          emphasis="tertiary"
          disabled={busy}
          onClick={() => {
            if (code) flow.changeEmail();
            else {
              flow.reset();
              setEmailOpen(false);
            }
          }}
        >
          {t({ id: "app.login.button.back" })}
        </Button>
      </form>
    );
  return (
    <div id="campaign-sign-in" tabIndex={-1} className="mt-4 flex scroll-mt-24 flex-wrap gap-2">
      {flow.enabled && (
        <Button disabled={busy} onClick={() => setEmailOpen(true)}>
          {t({ id: "app.login.button.email" })}
        </Button>
      )}
      <Button
        emphasis="secondary"
        disabled={busy}
        onClick={() => (auth.hasStoredCredential ? void signIn() : setPasskeyOpen(true))}
      >
        {t({ id: "app.login.button.continuePasskey" })}
      </Button>
      {auth.hasStoredCredential && (
        <Button emphasis="tertiary" disabled={busy} onClick={() => setPasskeyOpen(true)}>
          {t({ id: "app.login.button.useDifferentUsername" })}
        </Button>
      )}
      <Button emphasis="secondary" disabled={busy} onClick={() => auth.loginWithWallet()}>
        {t({ id: "app.login.button.connectWallet" })}
      </Button>
      {(failed || auth.error) && <p role="alert">{t({ id: "app.login.error.generic" })}</p>}
    </div>
  );
}
