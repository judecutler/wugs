//! Something worked out from the whole project and kept for the next time it
//! is asked for: the known morphs behind guesses, the index behind
//! "Sentences like this one". Built again once anything was written, except
//! that in a project where building takes a while it may lag a little, so
//! that work does not stop for it after every gloss.

use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

use wugs_core::Project;

pub(crate) struct Kept<T> {
    root: PathBuf,
    last: i64,
    built: Instant,
    took: Duration,
    value: Rc<T>,
}

/// Building that takes longer than this is noticed.
const NOTICED: Duration = Duration::from_millis(100);
/// How long a slow one is kept past a write: this many times what it took.
const WORTH: u32 = 20;

/// Whether what took `took` to build, `age` ago, still serves after a write.
fn serves(took: Duration, age: Duration) -> bool {
    took > NOTICED && age < took * WORTH
}

pub(crate) type Slot<T> = std::cell::RefCell<Option<Kept<T>>>;

/// The kept value, or a new one from `build`.
pub(crate) fn kept<T>(slot: &'static std::thread::LocalKey<Slot<T>>, p: &Project, build: impl FnOnce() -> Result<T, String>) -> Result<Rc<T>, String> {
    let last = p.proj.last_write()?;
    let had = slot.with(|c| c.borrow().as_ref().filter(|k| k.root == p.root && (k.last == last || serves(k.took, k.built.elapsed()))).map(|k| k.value.clone()));
    if let Some(v) = had {
        return Ok(v);
    }
    let start = Instant::now();
    let value = Rc::new(build()?);
    slot.with(|c| *c.borrow_mut() = Some(Kept { root: p.root.clone(), last, built: Instant::now(), took: start.elapsed(), value: value.clone() }));
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quick_build_never_lags_and_a_slow_one_lags_in_proportion() {
        let ms = Duration::from_millis;
        assert!(!serves(ms(5), ms(0)));
        assert!(serves(ms(1500), ms(10_000)));
        assert!(!serves(ms(1500), ms(31_000)));
    }
}
