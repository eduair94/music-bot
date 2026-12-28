import { describe, expect, it } from "vitest";
import { findEpisodeTitled } from "../../services/podcasts/episodeTitle";
import { episodeSearchWords, pickEpisodeVideo, type EpisodeVideo } from "../../services/podcasts/youtubeEpisode";

// Real answers of 2026-12-28: Spotify episode links that ended in "Nothing found" and what YouTube lists for them.
const TENEBRALIA = { title: "12 HISTORIAS DE TERROR PARA NO DORMIR (4 HORAS DE RELATOS DE TERROR REALES)", show: "SR. TENEBRALIA", durationSec: 13681 };
const CLASE_LIBRE = { title: "ME TERMINARON EN NAVIDAD ft. ALI BODOQUE | Clase Libre | Episodio #171", show: "Clase Libre", durationSec: 5462 };
const video = (id: string, title: string, author: string, durationSec: number | null): EpisodeVideo => ({ id, title, author, durationSec });

describe("a podcast episode in its show's feed", () => {
  // Live feeds of 2026-12-28: an old episode the feed no longer lists must not play one that sounds like it.
  it("is the one of that very title, but for capitals, accents and punctuation", () => {
    const titled = (...titles: string[]) => titles.map((title) => ({ title }));
    expect(findEpisodeTitled(titled("La Casa de las Viudas", "LA CASA DE LAS CALAVERAS!"), "La casa de las calaveras")).toBe(1);
    expect(findEpisodeTitled(titled("La Casa de las Viudas"), "La casa de las calaveras")).toBe(-1);
    expect(findEpisodeTitled(titled("Essentials: How to Learn Skills Faster", "How to Learn Skills Faster, Part 2"), "How to Learn Skills Faster")).toBe(-1);
    expect(findEpisodeTitled(titled("😀"), "🎧")).toBe(-1);
  });
});

describe("a podcast episode on YouTube", () => {
  it("is the video of the same title and length, not the similar ones listed with it", () => {
    const listed = [
      video("ZYR5ZLNdMD0", "4 HORAS DE LOS RELATOS MÁS ATERRADORES DEL 2025 | ESPECIAL AÑO NUEVO | HISTORIAS DE TERROR", "Mausoleo de los horrores", 14630),
      video("OchpPuGWJCg", "10 HISTORIAS DE TERROR PARA NO DORMIR (2 HORAS DE RELATOS DE TERROR REALES)", "El último huésped", 7822),
      video("itVy9yKK00M", "12 HISTORIAS DE TERROR PARA NO DORMIR (4 HORAS DE RELATOS DE TERROR REALES)", "Sr. Tenebralia", 13681)
    ];
    expect(pickEpisodeVideo(TENEBRALIA, listed)?.id).toBe("itVy9yKK00M");
  });

  it("may run a little shorter on the show's own channel (no Spotify ads)", () => {
    expect(pickEpisodeVideo(CLASE_LIBRE, [video("x6wVKJE_IHU", CLASE_LIBRE.title, "Clase Libre", 5422)])?.id).toBe("x6wVKJE_IHU");
    expect(pickEpisodeVideo(CLASE_LIBRE, [video("reupload000", CLASE_LIBRE.title, "Somebody", 5422)])).toBeNull();
    expect(pickEpisodeVideo(CLASE_LIBRE, [video("reupload000", CLASE_LIBRE.title, "Somebody", 5460)])?.id).toBe("reupload000");
  });

  it("is never another episode of the show, however alike the titles", () => {
    const other = CLASE_LIBRE.title.replace("171", "170");
    expect(pickEpisodeVideo(CLASE_LIBRE, [video("other000000", other, "Clase Libre", 5462)])).toBeNull();
  });

  it("tells parts written in words or roman numerals apart", () => {
    const part = (n: string) => `The Disappearance of the Lighthouse Keepers, Part ${n}`;
    for (const [asked, listed] of [["One", "Two"], ["I", "II"], ["uno", "dos"]]) {
      const episode = { title: part(asked), show: "Old Cases", durationSec: 3000 };
      expect(pickEpisodeVideo(episode, [video("other000000", part(listed), "Old Cases", 3050)])).toBeNull();
      expect(pickEpisodeVideo(episode, [video("same0000000", part(asked), "Old Cases", 3050)])?.id).toBe("same0000000");
    }
  });

  it("with a title any show may have, is somebody else's upload only when it names the show", () => {
    const trailer = { title: "Trailer", show: "Old Cases", durationSec: 90 };
    expect(pickEpisodeVideo(trailer, [video("stranger000", "Trailer", "Somebody", 90)])).toBeNull();
    expect(pickEpisodeVideo(trailer, [video("reupload000", "Old Cases Trailer", "Somebody", 90)])?.id).toBe("reupload000");
    expect(pickEpisodeVideo(trailer, [video("own00000000", "Trailer", "Old Cases", 90)])?.id).toBe("own00000000");
  });

  it("is nothing when a length is unknown, on either side", () => {
    expect(pickEpisodeVideo({ ...CLASE_LIBRE, durationSec: null }, [video("x6wVKJE_IHU", CLASE_LIBRE.title, "Clase Libre", 5422)])).toBeNull();
    expect(pickEpisodeVideo(CLASE_LIBRE, [video("x6wVKJE_IHU", CLASE_LIBRE.title, "Clase Libre", null)])).toBeNull();
    expect(pickEpisodeVideo(CLASE_LIBRE, [])).toBeNull();
  });

  it("is searched for with the show's name, unless the title already holds it", () => {
    expect(episodeSearchWords(CLASE_LIBRE)).toBe(CLASE_LIBRE.title);
    expect(episodeSearchWords({ title: "Episode 12", show: "The Daily", durationSec: 60 })).toBe("Episode 12 The Daily");
  });
});
