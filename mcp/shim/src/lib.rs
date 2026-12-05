// The ABI of UOR-Foundation/mcp's step root for a WebAssembly host: bytes in, bytes out, nothing decided here.
// `run` is LexLean's export of Hologram's root (UorMcp.Hologram.hologramRun) unedited; this only copies the turn in and the step out.
use hologram_mcp::{run, Bytes};
use std::cell::RefCell;

thread_local! { static OUT: RefCell<Vec<u8>> = RefCell::new(Vec::new()); }

/// Room for `len` bytes of input; the host writes the turn there and passes it to `step`, which takes it back.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let at = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    at
}

/// One step of the root over the turn at `ptr`: 0 with the step in `out_ptr`/`out_len`, 1 when the root overflowed,
/// 2 when a word of its answer is not a byte.
#[no_mangle]
pub extern "C" fn step(ptr: *mut u8, len: usize) -> u32 {
    let input = unsafe { Vec::from_raw_parts(ptr, len, len) };
    let answer = match run(Bytes::lit(&input)) { Ok(list) => list, Err(_) => return 1 };
    let mut out = Vec::new();
    let mut cursor = answer;
    while let Some((head, tail)) = cursor.uncons() {
        match u8::try_from(head) { Ok(byte) => out.push(byte), Err(_) => return 2 }
        cursor = tail;
    }
    OUT.with(|o| *o.borrow_mut() = out);
    0
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { OUT.with(|o| o.borrow().as_ptr()) }

#[no_mangle]
pub extern "C" fn out_len() -> usize { OUT.with(|o| o.borrow().len()) }
