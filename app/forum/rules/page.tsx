"use client";
import Link from "next/link";
import { useEffect } from "react";

/** Community guidelines. Members accept them when they join; the join page links here. */
export default function RulesPage() {
  useEffect(() => { document.title = "Community guidelines · Forum · The Global Report"; }, []);
  return (
    <div className="fm-rules">
      <p className="fm-crumbs"><Link href="/forum">Forum</Link></p>
      <h1>Community guidelines</h1>
      <p className="fm-lede">The forum is a place for sanctions and compliance practitioners to compare notes. These rules keep it useful and safe.</p>
      <ol>
        <li><strong>Be civil and professional.</strong> Disagree with arguments, not people. No harassment, threats, slurs or personal attacks.</li>
        <li><strong>Back up claims about listings.</strong> If you say a person, company or vessel is, or isn&apos;t, on a sanctions list, link the official source (OFAC, OFSI, the EU or the UN). A wrong claim can harm someone, so moderators remove unsupported ones quickly. Use the report reason &ldquo;Wrong about a sanctions listing&rdquo; if you see one.</li>
        <li><strong>Keep confidential information out.</strong> Never share non-public information from your employer or clients, and never reveal the content or existence of a suspicious activity report.</li>
        <li><strong>No personal information</strong> about private individuals: home addresses, phone numbers, ID numbers or private documents.</li>
        <li><strong>Nothing illegal</strong>, including help to evade sanctions or export controls.</li>
        <li><strong>Discussion, not legal advice.</strong> Posts are members&apos; own views. Check important decisions with your counsel or the regulator.</li>
        <li><strong>No spam or self-promotion.</strong> Say so when you have a commercial interest in what you recommend. New members can post one link per post until they reach the Member trust level.</li>
        <li><strong>Write your own posts.</strong> If you quote text written by an AI tool, say so.</li>
        <li><strong>One account per person, aged 18 or over.</strong> Don&apos;t pretend to be someone else or a government body.</li>
      </ol>
      <h2>How moderation works</h2>
      <ul>
        <li>Report anything that breaks these rules with the Report link on a post, message or profile. Moderators aim to look at every report within 24 hours. Enough reports from established members hide a post until a moderator has looked.</li>
        <li>Moderators can remove posts, lock or move topics, and warn, mute or suspend members. You are told the reason, and you can appeal each decision once within 30 days from your notifications. A moderator who wasn&apos;t involved decides the appeal.</li>
        <li>Private messages stay private. A moderator only sees a message if someone in the conversation reports it, and then only that message and the five before it.</li>
        <li>You can delete your own posts and block members. Deleting your account (on your <a href="/account">account page</a>) removes your profile and private messages; posts stay, shown as from a deleted member, so discussions still make sense.</li>
      </ul>
    </div>
  );
}
