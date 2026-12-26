"use client";
/**
 * Görsel anlatım simgeleri. Anahtarlar sunucudaki listeyle AYNI olmalı (apps/api/app/api/visuals.py → ICONS):
 * model her ögeye bu anahtarlardan birini seçer; bilinmeyen anahtar gelirse baş harf gösterilir.
 */
import {
  Users, User, Building2, Landmark, Globe, Coins, Banknote, Factory, ShoppingCart, Scale, BookOpen, Lightbulb,
  Target, Clock, Calendar, TrendingUp, TrendingDown, Shield, Heart, Brain, Dumbbell, Activity, FlaskConical,
  Microscope, Leaf, Map, Flag, Gavel, FileText, Calculator, ChartPie, ChartBar, Repeat, ArrowLeftRight, Handshake,
  Truck, Package, Wallet, Receipt, Briefcase, GraduationCap, Megaphone, Settings, Layers, Link2, Lock, Key, Eye,
  Search, TriangleAlert, CircleCheck, CircleX, Zap, Flame, Droplet, Sun, Thermometer, Stethoscope, Pill, Bone,
  Footprints, Timer, Trophy, Store, Wrench, Cpu, Database, Network, MessageCircle, Star, Compass, Puzzle, Sprout,
  Recycle, Percent, CircleDollarSign, HandCoins, ClipboardList, PenLine, Scroll, Crown, Swords, Ship, Utensils, Baby,
  CircleHelp, History, Hourglass, MapPin, GitBranch, Box, Table, Equal, PiggyBank, CreditCard, House, Atom, Dna,
  Vote, School, Hospital, Rocket, Newspaper, Languages,
  type LucideIcon,
} from "lucide-react";

const MAP: Record<string, LucideIcon> = {
  users: Users, user: User, building: Building2, bank: Landmark, globe: Globe, coins: Coins, money: Banknote,
  factory: Factory, cart: ShoppingCart, scale: Scale, book: BookOpen, idea: Lightbulb, target: Target, clock: Clock,
  calendar: Calendar, up: TrendingUp, down: TrendingDown, shield: Shield, heart: Heart, brain: Brain,
  muscle: Dumbbell, pulse: Activity, flask: FlaskConical, microscope: Microscope, leaf: Leaf, map: Map, flag: Flag,
  law: Gavel, document: FileText, calculator: Calculator, chart: ChartPie, bars: ChartBar, repeat: Repeat,
  exchange: ArrowLeftRight, handshake: Handshake, truck: Truck, package: Package, wallet: Wallet, receipt: Receipt,
  briefcase: Briefcase, education: GraduationCap, megaphone: Megaphone, gear: Settings, layers: Layers, link: Link2,
  lock: Lock, key: Key, eye: Eye, search: Search, warning: TriangleAlert, check: CircleCheck, cross: CircleX,
  energy: Zap, fire: Flame, water: Droplet, sun: Sun, temperature: Thermometer, health: Stethoscope, pill: Pill,
  bone: Bone, walk: Footprints, timer: Timer, trophy: Trophy, store: Store, tool: Wrench, chip: Cpu,
  database: Database, network: Network, chat: MessageCircle, star: Star, compass: Compass, puzzle: Puzzle,
  growth: Sprout, recycle: Recycle, percent: Percent, dollar: CircleDollarSign, pay: HandCoins,
  checklist: ClipboardList, pen: PenLine, scroll: Scroll, crown: Crown, war: Swords, ship: Ship, food: Utensils,
  child: Baby, question: CircleHelp, history: History, hourglass: Hourglass, pin: MapPin, branch: GitBranch,
  box: Box, table: Table, equal: Equal, savings: PiggyBank, card: CreditCard, home: House, atom: Atom, dna: Dna,
  vote: Vote, school: School, hospital: Hospital, rocket: Rocket, news: Newspaper, language: Languages,
};

export function VisualIcon({ name, size = 20, fallback }: { name?: string; size?: number; fallback: string }) {
  const I = name ? MAP[name] : undefined;
  if (I) return <I size={size} aria-hidden />;
  return <span aria-hidden className="font-heading text-[17px] font-semibold leading-none">{fallback}</span>;
}
