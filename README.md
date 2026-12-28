<p align="center">
  <img src="./assets/settings-header.png" alt="Homebridge and Advantage Air" width="640">
</p>

<h1 align="center">Homebridge Advantage Air</h1>

<p align="center">
  <strong>The original Homebridge integration for Advantage Air systems.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/homebridge-advantageair"><img src="https://img.shields.io/npm/v/homebridge-advantageair/beta?label=npm%20beta" alt="npm beta version"></a>
  <img src="https://img.shields.io/badge/status-beta%20software-blue" alt="Beta software">
  <a href="https://www.paypal.com/donate/?business=FWN5P4BP7NJT4&no_recurring=1&item_name=Shout+me+a+coffee+%3A%29&currency_code=AUD"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Donate-orange" alt="Buy Me a Coffee"></a>
  <a href="https://github.com/mitch7391/homebridge-advantageair/discussions"><img src="https://img.shields.io/badge/GitHub-Discussions-blue?logo=github" alt="GitHub Discussions"></a>
</p>

Bring compatible Advantage Air air conditioning systems and the MyPlace ecosystem into Apple Home. Building on the original Cmd4-based integration, this plugin offers a native Homebridge implementation with automatic accessory discovery and simpler configuration. No Cmd4 plugin or shell scripts are required for native v4.

*This is an independent community project and is not affiliated with or endorsed by Advantage Air.*

> [!IMPORTANT]
> **Beta software:** [v4.0.0-beta.4 release notes](https://github.com/mitch7391/homebridge-advantageair/releases/tag/v4.0.0-beta.4). Native v4 is prerelease software, and broader hardware compatibility is still being confirmed. Install only a version announced by the maintainer. [Read the beta testing and backup guidance](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/beta1-testing.md) before getting started.
>
> **Unpublished Beta 5 development features:** Native MyPlace fans and MyAir zone motion sensors are part of the upcoming Beta 5 development baseline. They are not available in the published Beta 4 release.
>
> Share successful installations and problems in the [Beta Testing & Feedback](https://github.com/mitch7391/homebridge-advantageair/discussions/categories/beta-testing-feedback).

## Supported Control Units

### Air Conditioning

e-zone · MyAir · MyAir4 · MyAir5  
MyPlace · zone10e · Fujitsu anywAIR

*These systems were supported by the original v3 plugin. Native v4 compatibility is being reconfirmed, with **e-zone** as the primary physically tested system. **zone10** and **MyAir3** were not known to work with v3 and remain unconfirmed. Share your results in [GitHub Discussions](https://github.com/mitch7391/homebridge-advantageair/discussions).*

**MyAir zone motion (Beta 5 development)**

The plugin automatically discovers eligible motion-equipped zones, whether they use temperature or percentage control. Each sensor appears as a separate, read-only Motion Sensor alongside existing zone controls and temperature sensors. No extra configuration is needed.

Controllers with recognised zone motion sensors are polled more frequently to improve responsiveness. Invalid or stale readings become unavailable instead of reporting a false clear. Short events may be missed between observations.

<a id="myplace-extras"></a>

### MyPlace

Automatically discovers supported individual MyPlace lights and Things:

| Accessory | Apple Home control |
| --- | --- |
| Relay lights | Lightbulb: On/Off |
| Dimmer lights | Lightbulb: On/Off and Brightness (0-100%) |
| Garage doors and gates | Garage Door Opener: Open/Closed |
| Blinds | Window Covering: Open/Closed endpoints only |
| General-purpose relays | Switch: On/Off |
| Dedicated fans (Beta 5 development) | Fan: On/Off |

Things lights, garage doors, gates, blinds and general-purpose relays can be individually excluded using **Disable Thing**. Garage doors, gates, blinds and general-purpose relays also support **Invert** for installations with reversed command and feedback polarity.

Dedicated MyPlace fans are discovered automatically. They have no Things settings cards and do not support **Disable Thing** or **Invert**. Once the plugin identifies a dedicated fan, it preserves any matching saved exceptions and ignores them for fan operation.

**Not currently supported:** Dedicated motorised window presentation, standalone MyMonitors sensor accessories, unrecognised MyPlace Things, intermediate blind positioning, blind Stop commands, and plugin-managed light groups or scenes. Supported accessories can still be used in Apple Home scenes and automations.

> [!NOTE]
> MyPlace support has been exercised with simulated controller data, as shown in the MyPlace examples below; further physical hardware and firmware confirmation is needed. Garage doors, gates, blinds and general-purpose relays reflect controller-reported state, not independent physical position, movement, obstruction or equipment-operation feedback. Keep the manufacturer's normal safety devices and operating procedures in place.

## How It Looks

### Air Conditioning

*Native thermostat with linked fan-speed control.*

<p align="center">
  <img src="./assets/aircon-thermostat-control-interface.png" alt="Advantage Air thermostat with linked fan-speed control in Apple Home" width="32.50%">
</p>

### Zone Control

*With temperature sensors and without temperature sensors.*

<p align="left">
  <img src="./assets/zone-with-sensors.png" alt="Zone control with temperature sensors" width="27.33%">
  <img src="./assets/zone-without-sensors.png" alt="Sensorless percentage-based zone control" width="27.59%">
  <img src="./assets/zone-percentage-control.png" alt="Adjustable percentage zone in Apple Home" width="29.88%">
</p>

#### Optional Zone Layouts

Choose how zones appear in Apple Home using **Zone Control Type** in each controller's Homebridge plugin settings:

| Layout | Zones with temperature sensors | Sensorless percentage zones |
| --- | --- | --- |
| Switch / Light (default) | Switch: On/Off | Lightbulb: On/Off and Brightness |
| Lights | Lightbulb: On/Off | Lightbulb: On/Off and Brightness |
| Fans | Fan: On/Off | Fan: On/Off and Rotation Speed |

For zones without temperature sensors, the **Brightness** or **Rotation Speed** slider adjusts how far the zone damper opens (0-100%). These Apple Home controls represent damper position rather than actual light brightness or air conditioner fan speed.

Enable **Link Zone Temperatures** to show readings from supported zone temperature sensors within their corresponding controls instead of separate temperature accessories. This works independently of the chosen layout and is off by default. Sensorless zones do not gain temperature sensors, and sensor-equipped controls do not gain damper-opening sliders.

Save settings and restart the Advantage Air child bridge (or Homebridge if not using a child bridge). Existing configurations keep **Switch / Light** with separate temperatures; no layout change is required.

> [!WARNING]
> Before changing zone control types or temperature linking, record affected Apple Home scenes and automations with screenshots or notes. Changes can remove affected scene and automation actions; scenes containing only affected zones may be deleted. Switching back does not automatically restore them.
>
> Back up Homebridge to protect its configuration and pairing/storage data. This does not back up or guarantee restoration of Apple Home room assignments, scenes or automations. Accessory identities, pairing and rooms were preserved in the documented physical e-zone tests, but cannot be guaranteed for every installation. See the [layout and migration guidance](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/v3-migration.md#zone-layout-options) and [hardware evidence and limitations](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/beta1-testing.md).

### Additional Controls

*Grouped MyZone selection and the native countdown timer.*

<p align="left">
  <img src="./assets/aircon-myzone-overview.png" alt="Grouped MyZone selection switches in Apple Home" width="29.90%">
  <img src="./assets/aircon-timer-control.png" alt="Native air conditioning timer with adjustable duration" width="29.90%">
</p>

### MyPlace Lighting

*Individual relay lights (On/Off) and dimmer lights (Brightness).*

<p align="left">
  <img src="./assets/myplace-lights-overview.png" alt="MyPlace lighting accessories in Apple Home" width="29.88%">
  <img src="./assets/myplace-dimmer-light-control.png" alt="MyPlace dimmer light control at 35%" width="29.89%">
  <img src="./assets/myplace-relay-light-control.png" alt="MyPlace relay light switched on" width="29.89%">
</p>

### MyPlace Garage Doors and Gates

*Native garage door controls for supported garage doors and gates. Both can be individually inverted where required.*

<p align="left">
  <img src="./assets/myplace-garage-gate-overview.png" alt="Driveway gate open and garage door closed in Apple Home" width="29.88%">
  <img src="./assets/myplace-gate-control.png" alt="Driveway gate control showing closed" width="29.90%">
  <img src="./assets/myplace-garage-control.png" alt="Garage door control showing closed" width="29.90%">
</p>

### MyPlace Blinds

*Native window covering controls with open and closed endpoints. Intermediate positions and physical movement feedback are not supported.*

<p align="left">
  <img src="./assets/myplace-blind-closed.png" alt="Bedroom blind closed in Apple Home" width="29.88%">
  <img src="./assets/myplace-blind-open.png" alt="Living room blind open in Apple Home" width="29.88%">
</p>

### MyPlace General-Purpose Relays

*General-purpose relays are exposed as native Switch services. Use the **Display As** option in Apple Home accessory settings to display a relay as a Light or Fan where appropriate, without changing the plugin configuration. Control remains binary On/Off; changing the display does not add dimming or speed control.*

<p align="left">
  <img src="./assets/myplace-relay-overview.png" alt="Both general-purpose relays on, displayed as a light and a fan" width="29.88%">
  <img src="./assets/myplace-relay-light.png" alt="General Relay 1 displayed as a light and switched on" width="29.88%">
  <img src="./assets/myplace-relay-fan.png" alt="General Relay 2 displayed as a fan and switched on" width="29.90%">
</p>

### MyPlace Dedicated Fans (Beta 5 development)

A dedicated MyPlace fan provides native On/Off control only. It has no speed, direction or oscillation controls. This accessory is separate from HVAC fan speed, the Fan layout for zone dampers and a general-purpose relay displayed as a fan in Apple Home.

The reported output cannot confirm that the motor is running. Physical testing with dedicated fan hardware is still outstanding.

## Installation

Getting started with Homebridge Advantage Air:

1. **Install the plugin:** Search for `homebridge-advantageair` in the Homebridge UI and install the announced beta version.
2. **Configure your controller:** Enter your Advantage Air controller's IP address and choose a name for your system. The API port is normally 2025 (10211 for Fujitsu anywAIR). A reserved controller IP address is recommended.
3. **Set up a Child Bridge (optional):** Use Homebridge's built-in Child Bridge feature to run Advantage Air independently of your other plugins.
4. **Save and restart:** Restart Homebridge or the Child Bridge as prompted to discover your supported accessories.
5. **Add to Apple Home:** Pair a new Child Bridge using the QR code provided by Homebridge, if needed, then arrange your discovered accessories in Apple Home.

**Planning an upgrade from native Beta 4?** Wait for the Beta 5 release announcement. Before upgrading, back up your Homebridge configuration and storage. Keep your controller settings, bridge identity and accessory cache. You normally won't need to reset pairing or delete the cache.

The plugin should retain compatible accessories and settings and automatically discover eligible fans and motion sensors. Review new accessories and affected automations after upgrading. Controlled testing preserved accessory identities, but Apple Home automation retention remains unverified.

**Upgrading from v3?** Migration is optional. Native v4 is a **separate plugin** and does not automatically migrate existing HomeKit accessories, rooms or automations. Do not replace or uninstall your Cmd4 setup without reading the [v3 Migration Guide](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/v3-migration.md).

**Compatibility:** Native v4 requires Node.js 22.10.0 or later in the 22.x series, 24.x or 26.x and Homebridge 1.8.5 or later in the 1.x series, or Homebridge 2.x. The selected Homebridge version and its dependencies must also support your Node.js version. Check the [beta testing guide](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/beta1-testing.md) for exact versions, backups and known limitations.

## Further Notes

For additional configuration information, troubleshooting and compatibility details, please visit the [Wiki](https://github.com/mitch7391/homebridge-advantageair/wiki) and [Documentation](https://github.com/mitch7391/homebridge-advantageair/tree/v4.0.0-beta.4/docs).

**Useful Guides:**

- [Getting Started & Beta Testing](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/beta1-testing.md)
- [Migrating from v3](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/v3-migration.md)
- [Diagnostics & Troubleshooting](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/docs/diagnostics.md)

> [!NOTE]
> This is a community-driven beta. Some historically supported controller configurations and physical MyPlace devices still need real-world confirmation. Keep your original controller app available and follow the manufacturer's normal operating safeguards.

## How You Can Help

This project has grown over the years thanks to the support, feedback and contributions of the Homebridge community. Whether you're a long-time user or just getting started, there are plenty of ways to get involved!

- **Join the Discussion:** Visit [GitHub Discussions](https://github.com/mitch7391/homebridge-advantageair/discussions) to ask questions, share your setup, exchange ideas and help other users.
- **Report Bugs:** Found something that isn't working? Open a [GitHub Issue](https://github.com/mitch7391/homebridge-advantageair/issues) with the details so we can investigate.
- **Test Compatibility:** Help confirm support for different Advantage Air controllers, firmware versions and MyPlace accessories. Successful test results are just as valuable as bug reports!
- **Suggest Improvements:** Have an idea for a new feature or improvement? We'd love to hear it in Discussions.
- **Contribute Code:** Developers are welcome to contribute fixes and improvements through Pull Requests.
- **Show Your Support:** If you enjoy the plugin, consider giving the repository a ⭐ on GitHub, or [shouting me a coffee](https://www.paypal.com/donate/?business=FWN5P4BP7NJT4&no_recurring=1&item_name=Shout+me+a+coffee+%3A%29&currency_code=AUD)!

This is a community-driven project maintained in spare time. Contributions and helping fellow users are always appreciated, but response times may vary. Donations are entirely optional and don't provide priority support.

## Special Thanks

This project wouldn't be where it is today without the kindness, knowledge and contributions of some wonderful people along the way.

- **[John Talbot](https://github.com/ztalbot2000):** For his incredible dedication to [homebridge-cmd4](https://github.com/ztalbot2000/homebridge-cmd4), and the countless improvements, guidance and contributions that helped bring the original Advantage Air integration to life. His generosity with his time and expertise, and above all, his friendship, have been invaluable throughout this journey.

- **[Ung Sing Wong](https://github.com/uswong):** For his extensive programming knowledge and contributions to the original plugin, helping implement many of the features and improvements I'd envisioned, and for carrying the torch over the past two years through his own MyPlace integration.

- **[TimofeyK](https://github.com/TimofeyK):** For his patience, encouragement and willingness to help someone with very little programming experience take those first steps. Without that early support, this project may never have gotten off the ground.

- **My wonderful wife, Sarah:** For her endless patience and understanding as this little project grew into something of an obsession over the years. And, of course, for continuing to be misunderstood by Siri for my amusement!

- **My little Toads:** For always keeping me on my toes, and for giving me two very good reasons to find a better balance between the projects I love and the people I love even more.

A heartfelt thank you also goes to everyone who has tested, contributed, shared feedback or simply enjoyed using the plugin over the years. Your support has made this project a genuinely rewarding experience.

For a look back at the original Cmd4-based implementation and its history, see the [v3 README](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/README-v3.md).

## Licence

This project is distributed under the [MIT Licence](https://github.com/mitch7391/homebridge-advantageair/blob/v4.0.0-beta.4/LICENSE).
