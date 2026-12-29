import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search";

const play = ["/play", "Play a song, a playlist or music from a link", "/play <song>"];

describe("matchesSearch", () => {
  it.each(["play", "PLAY", " /play ", "ｐｌａｙ", "／ＰＬＡＹ", "play music", "music　play", "song link", ""])("finds /play for %j", (query) => {
    expect(matchesSearch(play, query)).toBe(true);
  });

  it.each(["pause", "play pause", "plya", "🎵"])("does not find it for %j", (query) => {
    expect(matchesSearch(play, query)).toBe(false);
  });

  it("does not ask for accents, and takes them when typed", () => {
    const row = ["/lyrics", "Muestra la letra de una canción"];
    expect(matchesSearch(row, "cancion")).toBe(true);
    expect(matchesSearch(row, "CANCIÓN letra")).toBe(true);
  });

  it("finds Japanese, Korean and Arabic text as it is written", () => {
    expect(matchesSearch(["/queue", "再生待ちのキューを表示"], "ｷｭｰ")).toBe(true);
    expect(matchesSearch(["/queue", "대기열을 표시합니다"], "대기열")).toBe(true);
    expect(matchesSearch(["/queue", "عرض قائمة الانتظار"], "قائمة")).toBe(true);
    expect(matchesSearch(["/play", "تشغيل أغنية"], "اغنية")).toBe(true);
  });
});
