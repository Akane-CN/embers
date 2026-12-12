/* CKB-VM never unwinds: leave out the unwind tables. */
SECTIONS { /DISCARD/ : { *(.eh_frame) *(.eh_frame_hdr) *(.comment) } } INSERT AFTER .text;
