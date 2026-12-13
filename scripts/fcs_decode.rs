#![no_std]

use core::arch::wasm32;
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    wasm32::unreachable()
}

// The caller checks the FCS segment and owns the aligned output scratch area.
// Input DATA need not be aligned. Specializing width and endianness keeps both
// branches outside the loop. Linear preprocessing retains JS operation order.
unsafe fn decode<const WIDTH: usize, const LITTLE: bool>(
    input: *const u8, output: *mut f64, stride: usize, rows: usize, time: f64, gain: f64,
) -> u32 {
    let mut nonfinite = 0;
    for row in 0..rows {
        let ptr = input.add(row * stride);
        let value = if WIDTH == 4 {
            let bits = ptr.cast::<u32>().read_unaligned();
            f32::from_bits(if LITTLE { bits } else { bits.swap_bytes() }) as f64
        } else {
            let bits = ptr.cast::<u64>().read_unaligned();
            f64::from_bits(if LITTLE { bits } else { bits.swap_bytes() })
        };
        let value = if time == 1.0 { value } else { value * time };
        let value = if gain == 0.0 || gain == 1.0 { value } else { value / gain };
        nonfinite += u32::from(!value.is_finite());
        output.add(row).write(value);
    }
    nonfinite
}

#[no_mangle]
pub unsafe extern "C" fn decode_column(
    input: *const u8, output: *mut f64, stride: usize, rows: usize, width: usize,
    little: u32, time: f64, gain: f64,
) -> u32 {
    match (width, little != 0) {
        (4, true) => decode::<4, true>(input, output, stride, rows, time, gain),
        (4, false) => decode::<4, false>(input, output, stride, rows, time, gain),
        (8, true) => decode::<8, true>(input, output, stride, rows, time, gain),
        (8, false) => decode::<8, false>(input, output, stride, rows, time, gain),
        _ => wasm32::unreachable(),
    }
}
