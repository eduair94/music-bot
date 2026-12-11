"use client";

import { relTime } from "@/lib/admin/format";
import type { AdminPremium } from "@/types/admin";
import { Chip, ConsoleTable, Label, Loader, Panel, Row, Unavailable } from "./ui";
import { usePolling } from "./usePolling";


const cell = "px-3 py-2 border-b border-line/60 md:whitespace-nowrap";

export function PremiumPanel() {
  const { data, error, loading } = usePolling<AdminPremium>("/api/admin/premium", 0);
  if (loading && !data) return <Loader />;
  if (error || !data) return <Unavailable what={`Premium data${error ? ` (${error})` : ""}`} />;

  return (
    <div className="space-y-4">
      <Panel className="p-0 overflow-hidden">
        <div className="p-4 border-b border-line flex justify-between">
          <Label>Patrons</Label>
          <Label>{data.patrons.filter((p) => p.isPremium).length} active</Label>
        </div>
        {data.patrons.length === 0 ? (
          <p className="p-4 text-xs text-dust font-mono">No patrons synced.</p>
        ) : (
          <ConsoleTable headers={["Patron", "Tier", "Status", "Pledge", "Lifetime", "Last charge"]}>
            {data.patrons.map((p) => (
              <Row key={p.discordId}>
                <td className={cell}>
                  <div className="text-cream">{p.fullName || p.discordId}</div>
                  <div className="font-mono text-[11px] text-dust">{p.discordId}</div>
                </td>
                <td className={cell}>
                  {p.tierTitle || "—"} {p.isFounder && <Chip tone="amber">founder</Chip>}
                </td>
                <td className={cell}>
                  <Chip tone={p.isPremium ? "signal" : "dust"}>{p.patronStatus}</Chip>
                </td>
                <td className={`${cell} stat-readout`}>${p.pledgeUsd.toFixed(2)}</td>
                <td className={`${cell} stat-readout`}>${p.lifetimeUsd.toFixed(2)}</td>
                <td className={`${cell} font-mono text-xs text-dune`}>
                  {p.lastChargeDate ? relTime(p.lastChargeDate) : "—"} {p.lastChargeStatus && `· ${p.lastChargeStatus}`}
                </td>
              </Row>
            ))}
          </ConsoleTable>
        )}
      </Panel>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel className="p-0 overflow-hidden">
          <div className="p-4 border-b border-line">
            <Label>Premium servers</Label>
          </div>
          {data.premiumGuilds.length === 0 ? (
            <p className="p-4 text-xs text-dust font-mono">None linked.</p>
          ) : (
            <ConsoleTable headers={["Server", "Patron", "Bitrate", "Linked"]}>
              {data.premiumGuilds.map((g) => (
                <Row key={g.guildId}>
                  <td className={cell}>
                    <div className="text-cream">{g.guildName || g.guildId}</div>
                    <div className="font-mono text-[11px] text-dust">{g.guildId}</div>
                  </td>
                  <td className={`${cell} font-mono text-xs`}>{g.discordId}</td>
                  <td className={cell}>
                    <Chip tone={g.isActive ? "amber" : "dust"}>{g.audioBitrate}kbps</Chip>
                  </td>
                  <td className={`${cell} font-mono text-xs text-dune`}>{relTime(g.linkedAt)}</td>
                </Row>
              ))}
            </ConsoleTable>
          )}
        </Panel>

        <Panel className="p-0 overflow-hidden">
          <div className="p-4 border-b border-line">
            <Label>Linked bots</Label>
          </div>
          {data.linkedBots.length === 0 ? (
            <p className="p-4 text-xs text-dust font-mono">No linked bots.</p>
          ) : (
            <ConsoleTable headers={["Bot", "Owner", "Status", "Guilds", "Plays"]}>
              {data.linkedBots.map((b) => (
                <Row key={b.botId}>
                  <td className={cell}>
                    <div className="text-cream">{b.botUsername}</div>
                    <div className="font-mono text-[11px] text-dust">{b.botId}</div>
                  </td>
                  <td className={`${cell} text-dune`}>{b.ownerUsername}</td>
                  <td className={cell} title={b.lastError ?? undefined}>
                    <Chip tone={b.status === "online" ? "signal" : b.status === "error" ? "clip" : "dust"}>{b.status}</Chip>
                  </td>
                  <td className={`${cell} stat-readout`}>{b.totalGuilds}</td>
                  <td className={`${cell} stat-readout`}>{b.totalSongsPlayed}</td>
                </Row>
              ))}
            </ConsoleTable>
          )}
        </Panel>
      </div>
    </div>
  );
}
