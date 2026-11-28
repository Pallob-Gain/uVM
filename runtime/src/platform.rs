// uVM physical-platform interface. Project license not yet selected.
//! Hardware operations, with UART output committed at yields and callback completion.
use std::cell::RefCell;
use std::rc::Rc;

pub use super::hardware::{Bus, Connection, Display, Gpio, Hardware as HardwareDescription, Uart};

/// An application's exclusively owned hardware backend. All methods run on its
/// execution thread. Configure and shutdown must support repeated reset cycles.
/// Shutdown must also release partially configured hardware after an error.
pub trait PlatformHardware {
    fn configure(&mut self, hardware: &HardwareDescription) -> Result<(), String>;
    fn gpio_read(&mut self, pin: u16) -> Result<bool, String>;
    fn gpio_write(&mut self, pin: u16, value: bool) -> Result<(), String>;
    fn serial_write(&mut self, port: u8, bytes: &[u8]) -> Result<(), String>;
    /// Cooperatively service platform work without reentering application code.
    fn scheduler_yield(&mut self) -> Result<(), String> {
        std::thread::sleep(std::time::Duration::from_millis(1));
        Ok(())
    }
    fn watchdog_start(&mut self, _timeout_ms: u32) -> Result<(), String> {
        Err("application watchdog is unsupported on this platform".into())
    }
    fn watchdog_feed(&mut self) -> Result<(), String> {
        Err("application watchdog is not active".into())
    }
    fn watchdog_stop(&mut self) -> Result<(), String> {
        Err("application watchdog is not active".into())
    }
    fn shutdown(&mut self);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yield_commits_only_new_serial_bytes_and_never_duplicates_final_flush() {
        #[derive(Default)]
        struct Observed {
            bytes: Vec<u8>,
            yields: usize,
        }
        struct Host(Rc<RefCell<Observed>>);
        impl PlatformHardware for Host {
            fn configure(&mut self, _: &HardwareDescription) -> Result<(), String> {
                Ok(())
            }
            fn gpio_read(&mut self, _: u16) -> Result<bool, String> {
                Ok(false)
            }
            fn gpio_write(&mut self, _: u16, _: bool) -> Result<(), String> {
                Ok(())
            }
            fn serial_write(&mut self, port: u8, bytes: &[u8]) -> Result<(), String> {
                assert_eq!(port, 1);
                self.0.borrow_mut().bytes.extend_from_slice(bytes);
                Ok(())
            }
            fn scheduler_yield(&mut self) -> Result<(), String> {
                self.0.borrow_mut().yields += 1;
                Ok(())
            }
            fn shutdown(&mut self) {}
        }
        let observed = Rc::new(RefCell::new(Observed::default()));
        let mut native = crate::NativeState::default();
        native.platform = Some(Rc::new(RefCell::new(Box::new(Host(observed.clone())))));
        native.serial_ports = vec![1];
        native.serial = vec![crate::SerialState::default()];
        native.serial[0].tx.extend_from_slice(b"first");
        native.scheduler_yield().unwrap();
        native.scheduler_yield().unwrap();
        native.serial[0].tx.extend_from_slice(b"second");
        native.commit_serial().unwrap();
        native.commit_serial().unwrap();
        assert_eq!(observed.borrow().bytes, b"firstsecond");
        assert_eq!(observed.borrow().yields, 2);
        assert_eq!(native.serial[0].tx, b"firstsecond"); // Snapshot still describes the command.
    }
}

pub(super) type SharedHardware = Rc<RefCell<Box<dyn PlatformHardware>>>;

impl super::NativeState {
    pub(super) fn commit_serial(&mut self) -> Result<(), String> {
        let Some(platform) = &self.platform else {
            return Ok(());
        };
        let mut platform = platform.borrow_mut();
        for (port, serial) in self.serial_ports.iter().zip(&mut self.serial) {
            if serial.committed < serial.tx.len() {
                platform.serial_write(*port, &serial.tx[serial.committed..])?;
                serial.committed = serial.tx.len();
            }
        }
        Ok(())
    }
    pub(super) fn gpio_read(&mut self, resource: usize) -> Result<bool, String> {
        let value = self
            .gpio_values
            .get_mut(resource)
            .ok_or("GPIO resource is unavailable")?;
        if let Some(platform) = &self.platform {
            let pin = *self
                .gpio_pins
                .get(resource)
                .ok_or("GPIO pin is unavailable")?;
            *value = platform.borrow_mut().gpio_read(pin)?;
        }
        Ok(*value)
    }

    pub(super) fn gpio_write(&mut self, resource: usize, value: bool) -> Result<(), String> {
        let output = self
            .gpio_values
            .get_mut(resource)
            .ok_or("GPIO resource is unavailable")?;
        if let Some(platform) = &self.platform {
            let pin = *self
                .gpio_pins
                .get(resource)
                .ok_or("GPIO pin is unavailable")?;
            platform.borrow_mut().gpio_write(pin, value)?;
        }
        *output = value;
        Ok(())
    }
}
