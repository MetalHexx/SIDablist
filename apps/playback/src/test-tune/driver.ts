/** Where the PSID loads, and where its init routine sits. Play is the second jump-table entry. */
export const LOAD_ADDRESS = 0x1000;
export const INIT_ADDRESS = 0x1000;
export const PLAY_ADDRESS = 0x1003;

/** The script follows the driver directly; the driver's own bytes below point at it. */
export const SCRIPT_ADDRESS = 0x1060;

/**
 * The 6502 driver, hand-assembled. The bytes are the source of truth; the listing beside each
 * explains them. Change both together and re-run `test-tune.spec.ts`.
 *
 * Zero page: `$FB/$FC` is the script pointer, `$FD` the wait counter.
 * Script entries are two bytes: `(register 0-24, value)` stores to `$D400 + register`;
 * `($FE, n)` waits `n` frames (this frame ends); `($FF, 0)` restarts the script.
 */
// prettier-ignore
export const DRIVER: readonly number[] = [
  // jump table
  0x4c, 0x06, 0x10, // 1000  JMP $1006 (init)
  0x4c, 0x1d, 0x10, // 1003  JMP $101D (play)

  // init: silence $D400-$D418, point at the script, clear the wait counter
  0xa2, 0x18,       // 1006  LDX #$18
  0xa9, 0x00,       // 1008  LDA #$00
  0x9d, 0x00, 0xd4, // 100A  STA $D400,X   ; silence
  0xca,             // 100D  DEX
  0x10, 0xfa,       // 100E  BPL $100A
  0xa9, 0x60,       // 1010  LDA #<script
  0x85, 0xfb,       // 1012  STA $FB
  0xa9, 0x10,       // 1014  LDA #>script
  0x85, 0xfc,       // 1016  STA $FC
  0xa9, 0x00,       // 1018  LDA #$00
  0x85, 0xfd,       // 101A  STA $FD
  0x60,             // 101C  RTS

  // play: count a wait down, else run entries
  0xa5, 0xfd,       // 101D  LDA $FD
  0xf0, 0x03,       // 101F  BEQ $1024
  0xc6, 0xfd,       // 1021  DEC $FD
  0x60,             // 1023  RTS
  0xa0, 0x00,       // 1024  LDY #$00      ; read
  0xb1, 0xfb,       // 1026  LDA ($FB),Y   ; register byte
  0xc9, 0xfe,       // 1028  CMP #$FE
  0xf0, 0x11,       // 102A  BEQ $103D     ; wait
  0xc9, 0xff,       // 102C  CMP #$FF
  0xf0, 0x19,       // 102E  BEQ $1049     ; restart
  0xaa,             // 1030  TAX
  0xc8,             // 1031  INY
  0xb1, 0xfb,       // 1032  LDA ($FB),Y   ; value byte
  0x9d, 0x00, 0xd4, // 1034  STA $D400,X
  0x20, 0x54, 0x10, // 1037  JSR $1054     ; advance
  0x4c, 0x24, 0x10, // 103A  JMP $1024
  0xc8,             // 103D  INY           ; wait
  0xb1, 0xfb,       // 103E  LDA ($FB),Y   ; n
  0x38,             // 1040  SEC
  0xe9, 0x01,       // 1041  SBC #$01
  0x85, 0xfd,       // 1043  STA $FD
  0x20, 0x54, 0x10, // 1045  JSR $1054     ; advance
  0x60,             // 1048  RTS           ; ends this frame
  0xa9, 0x60,       // 1049  LDA #<script  ; restart
  0x85, 0xfb,       // 104B  STA $FB
  0xa9, 0x10,       // 104D  LDA #>script
  0x85, 0xfc,       // 104F  STA $FC
  0x4c, 0x24, 0x10, // 1051  JMP $1024
  0x18,             // 1054  CLC           ; advance: pointer += 2
  0xa5, 0xfb,       // 1055  LDA $FB
  0x69, 0x02,       // 1057  ADC #$02
  0x85, 0xfb,       // 1059  STA $FB
  0x90, 0x02,       // 105B  BCC $105F
  0xe6, 0xfc,       // 105D  INC $FC
  0x60,             // 105F  RTS
];
