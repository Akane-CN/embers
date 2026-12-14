//! Runs the embers-run type script in CKB-VM through ckb-testtool.
//! Build the script first: (cd ../embers-run && cargo build --release)
#[cfg(test)]
mod duel;
#[cfg(test)]
mod offer;
mod sponsor;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod result;
#[cfg(test)]
mod adversarial;
#[cfg(test)]
mod adversarial2;
#[cfg(test)]
mod adversarial3;
#[cfg(test)]
mod adversarial4;
#[cfg(test)]
mod adversarial5;
