// The few icons the site uses (lucide, ISC licence), drawn as inline SVG.
import {
  createElement, ArrowDown, ArrowUp, ArrowDownToLine, ChevronDown, ArrowUpFromLine, Check, CircleAlert, Copy, Download, FileText, Folder,
  Globe, Infinity as InfinityIcon, Moon, Sun, MousePointer2, Lock, MonitorSmartphone, QrCode, ShieldCheck, Server, Upload, UserX, Users, Wifi, X, Zap,
  Github, Scale, Copyright, Clock, Unplug, Smartphone, Laptop, KeyRound, Fingerprint, ArrowRight, Code, Gift, CloudOff, ScanLine, BadgeCheck, Link,
} from 'lucide';

const ICONS = {
  down: ArrowDown, up: ArrowUp, receive: ArrowDownToLine, chevron: ChevronDown, send: ArrowUpFromLine, check: Check, alert: CircleAlert, copy: Copy, download: Download,
  file: FileText, folder: Folder, globe: Globe, pointer: MousePointer2, infinity: InfinityIcon, lock: Lock, devices: MonitorSmartphone,
  moon: Moon, sun: Sun, qr: QrCode, shield: ShieldCheck, server: Server, upload: Upload, noaccount: UserX, users: Users, wifi: Wifi, x: X, zap: Zap, github: Github, scale: Scale, copyright: Copyright, clock: Clock, unplug: Unplug,
  phone: Smartphone, laptop: Laptop, key: KeyRound, fingerprint: Fingerprint, right: ArrowRight, code: Code, gift: Gift, cloudoff: CloudOff, scan: ScanLine, badge: BadgeCheck, link: Link,
};

export function icon(name, size = 20) {
  const svg = createElement(ICONS[name], { width: size, height: size, 'aria-hidden': 'true', focusable: 'false', class: 'icon' });
  return svg;
}
