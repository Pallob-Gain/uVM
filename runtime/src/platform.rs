// uVM physical-platform interface. Project license not yet selected.
//! Synchronous hardware operations, with UART output committed after callbacks.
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
    fn shutdown(&mut self);
}

pub(super) type SharedHardware = Rc<RefCell<Box<dyn PlatformHardware>>>;

impl super::NativeState {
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
