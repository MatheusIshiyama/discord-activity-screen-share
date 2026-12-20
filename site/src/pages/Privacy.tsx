import { APP_NAME, EFFECTIVE_DATE, SUPPORT_EMAIL } from "../config";

const heading = "mt-10 text-xl font-semibold text-white";
const paragraph = "mt-4 text-slate-300";
const list = "mt-4 list-disc space-y-3 pl-6 text-slate-300";
const code = "rounded bg-slate-800 px-1.5 py-0.5 text-sm text-slate-100";
const link = "text-indigo-400 transition hover:text-indigo-300";

export function Privacy() {
  return (
    <article className="py-14 leading-relaxed">
      <h1 className="text-3xl font-bold tracking-tight text-white">
        Privacy Policy for {APP_NAME}
      </h1>
      <p className="mt-3 text-sm text-slate-500">
        Effective date: {EFFECTIVE_DATE}
      </p>
      <p className="mt-8 text-slate-300">
        {APP_NAME} is a Discord Activity that lets people in a voice channel
        share their screen with sound. This policy describes the instance
        operated by the developer. If you use a self-hosted instance run by
        someone else, that operator is responsible for your data there.
      </p>

      <h2 className={heading}>What we receive</h2>
      <ul className={list}>
        <li>
          Your Discord user ID, username, display name and avatar, and your
          member information in the server where you launch the Activity,
          through Discord OAuth scopes <code className={code}>identify</code>{" "}
          and <code className={code}>guilds.members.read</code>. We use this
          only to show who is in the session and who is sharing.
        </li>
        <li>
          The screen video and audio you choose to share. It is relayed in
          real time to the other people in the same Activity session.
        </li>
        <li>
          Basic technical data needed to run the service, such as connection
          timestamps and IP addresses seen by the server and its tunnel
          provider.
        </li>
      </ul>

      <h2 className={heading}>What we do not do</h2>
      <ul className={list}>
        <li>
          We do not record, store or replay your screen video or audio. The
          server keeps only the latest codec configuration and one video
          keyframe in memory, so someone joining late can start watching.
          That memory is discarded when the session ends or the server
          restarts.
        </li>
        <li>We do not use advertising or analytics trackers.</li>
        <li>
          We do not sell or share personal data with third parties, except
          the infrastructure providers needed to run the service (hosting and
          tunnel) and Discord itself.
        </li>
      </ul>

      <h2 className={heading}>Retention</h2>
      <p className={paragraph}>
        Session data lives only in server memory for the duration of the
        session. We do not keep a database of users or shared content.
        Technical logs, if any, are kept only as long as needed to operate
        and secure the service.
      </p>

      <h2 className={heading}>Your choices and data requests</h2>
      <p className={paragraph}>
        You can stop sharing at any time, leave the Activity, and revoke the
        app's access in your Discord settings under Authorized Apps. You may
        also request access to, correction of, or deletion of any personal
        data we hold about you. Since we do not store accounts or shared
        content, there is usually nothing to delete, but we will check and
        respond to every request. Send privacy requests to{" "}
        <a className={link} href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>

      <h2 className={heading}>Reporting problems</h2>
      <p className={paragraph}>
        To report a privacy concern, abuse, or a violation of Discord's
        platform rules connected to this app, contact{" "}
        <a className={link} href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
        . Reports are reviewed and acted on as appropriate.
      </p>

      <h2 className={heading}>Changes</h2>
      <p className={paragraph}>
        If this policy changes, the updated version will be published at this
        address with a new effective date.
      </p>
    </article>
  );
}
