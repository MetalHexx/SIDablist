// Short excerpts of HVSC #86's `STIL.txt` and `Songlengths.md5`, the entries written out whole, as
// the Windows-1252 bytes the real files are. Not the full documents: those are covered by the bench.

/** Windows-1252 bytes of `text`, which here holds nothing outside Latin-1. */
export const windows1252Bytes = (text: string): Uint8Array =>
  new Uint8Array(Buffer.from(text, 'latin1'));

export const STIL_EXCERPT = `#
# STIL excerpt: the entries the storage specs read.
#

/MUSICIANS/B/Bjerregaard_Johannes/Depeche_Mode_Songs.sid
COMMENT: See /MUSICIANS/B/Bjerregaard_Johannes/Thunder_Force.sid for more info.
(#1)
  TITLE: Black Celebration [from Black Celebration]
 ARTIST: Depeche Mode
(#2)
  TITLE: Flexible
 ARTIST: Depeche Mode

/DEMOS/A-F/Audiomix_v2.sid
  TITLE: Boys (Summertime Love) [from Sabrina] (0:00)
 ARTIST: Sabrina Salerno
  TITLE: Straight Up [from Forever Your Girl] (0:18)
 ARTIST: Paula Abdul
COMMENT: Mixes both tunes during the whole song.

/GAMES/S-Z/Wastelands.sid
(#1)
 AUTHOR: Andreas Last
(#2)
 AUTHOR: Tamo K\u00f6hler
  TITLE: Fade to Grey [from Visage]
 ARTIST: Visage
`;

export const SONGLENGTHS_EXCERPT = `[Database]
; /MUSICIANS/B/Bjerregaard_Johannes/Depeche_Mode_Songs.sid
e523f2fd8daa14fa6ddb00f976316b04=4:51 3:20 3:14 2:35 1:12
; /DEMOS/0-9/12th_Sector_Music.sid
c7c299ce06ec5ccffb2261fb11b42a73=4:33.108
`;

export const STIL_EXCERPT_BYTES = windows1252Bytes(STIL_EXCERPT);
export const SONGLENGTHS_EXCERPT_BYTES = windows1252Bytes(SONGLENGTHS_EXCERPT);
