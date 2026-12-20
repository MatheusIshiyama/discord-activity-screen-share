import { APP_NAME, EFFECTIVE_DATE, SUPPORT_EMAIL } from "../config";

const heading = "mt-10 text-xl font-semibold text-white";
const paragraph = "mt-4 text-slate-300";
const link = "text-indigo-400 transition hover:text-indigo-300";

export function Terms() {
  return (
    <article className="py-14 leading-relaxed">
      <h1 className="text-3xl font-bold tracking-tight text-white">
        Terms of Service for {APP_NAME}
      </h1>
      <p className="mt-3 text-sm text-slate-500">
        Effective date: {EFFECTIVE_DATE}
      </p>
      <p className="mt-8 text-slate-300">
        {APP_NAME} is a small open source Discord Activity for sharing your
        screen with sound inside a voice channel. By using the
        developer-operated instance, you agree to these terms.
      </p>

      <h2 className={heading}>The service</h2>
      <p className={paragraph}>
        The instance is provided as is, for personal use with friends and
        communities. It may be offline, limited to invited users or servers,
        or changed at any time without notice. There is no guarantee of
        availability, quality or support.
      </p>

      <h2 className={heading}>Your content and conduct</h2>
      <p className={paragraph}>
        You are responsible for what you share. Only share content you have
        the right to share. Do not use the service to break the law, infringe
        other people's rights, harass anyone, or share content that violates
        Discord's Terms of Service and Community Guidelines. The operator may
        restrict or remove access for abuse or to protect the service.
      </p>

      <h2 className={heading}>Self-hosting</h2>
      <p className={paragraph}>
        The source code is available under its open source license. If you
        run your own instance, you are its operator and are responsible for
        it, including its privacy policy, terms and compliance with Discord's
        developer policies.
      </p>

      <h2 className={heading}>Liability</h2>
      <p className={paragraph}>
        To the maximum extent permitted by law, the developer is not liable
        for damages arising from use of, or inability to use, the service.
      </p>

      <h2 className={heading}>Reporting abuse</h2>
      <p className={paragraph}>
        If someone uses this service to violate these terms, Discord's Terms
        of Service, or the Discord Community Guidelines, report it to{" "}
        <a className={link} href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
        . Reports are reviewed and access may be restricted or removed.
      </p>

      <h2 className={heading}>Contact</h2>
      <p className={paragraph}>
        Questions about these terms:{" "}
        <a className={link} href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </article>
  );
}
