// Icons that the chat, the task composer and the task steps add to those of the dashboard.
import {
  Activity01Icon,
  Alert02Icon,
  ArrowUp01Icon,
  AtSignIcon,
  BanIcon,
  BarChartIcon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  CheckmarkSquare01Icon,
  CircleIcon,
  Clock01Icon,
  CloudIcon,
  CommandIcon,
  Copy01Icon,
  CpuIcon,
  DashboardSpeed01Icon,
  Delete02Icon,
  Download01Icon,
  EraserIcon,
  FileSpreadsheetIcon,
  Folder01Icon,
  FolderGit2Icon,
  GitBranchIcon,
  GitPullRequestIcon,
  Globe02Icon,
  HashIcon,
  KanbanIcon,
  LaptopIcon,
  LayoutGridIcon,
  LeftToRightListDashIcon,
  LicensePinIcon,
  Link02Icon,
  ListEndIcon,
  LoaderCircleIcon,
  LockIcon,
  Maximize02Icon,
  Mic01Icon,
  MonitorIcon,
  NetworkIcon,
  PanelRightIcon,
  PanelsTopLeftIcon,
  PaperclipIcon,
  PencilIcon,
  PlugIcon,
  Presentation01Icon,
  ReplyIcon,
  RotateCcwIcon,
  SentIcon,
  ServerIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Square01Icon,
  SquareChartGanttIcon,
  StarIcon,
  StickyNote01Icon,
  UserCheck01Icon,
  UserMultiple02Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { JSX } from "react";
import { defineIcon } from "./define-icon";

export const Ban = defineIcon("Ban", BanIcon);
export const Clock = defineIcon("Clock", Clock01Icon);
export const Copy = defineIcon("Copy", Copy01Icon);
export const Download = defineIcon("Download", Download01Icon);
export const FileSpreadsheet = defineIcon("FileSpreadsheet", FileSpreadsheetIcon);
export const FolderGit2 = defineIcon("FolderGit2", FolderGit2Icon);
export const Laptop = defineIcon("Laptop", LaptopIcon);
export const Link2 = defineIcon("Link2", Link02Icon);
export const Lock = defineIcon("Lock", LockIcon);
export const Maximize2 = defineIcon("Maximize2", Maximize02Icon);
export const PanelsTopLeft = defineIcon("PanelsTopLeft", PanelsTopLeftIcon);
export const Presentation = defineIcon("Presentation", Presentation01Icon);
export const Reply = defineIcon("Reply", ReplyIcon);
export const Star = defineIcon("Star", StarIcon);
export const StickyNote = defineIcon("StickyNote", StickyNote01Icon);
export const Wrench = defineIcon("Wrench", Wrench01Icon);
export const Activity = defineIcon("Activity", Activity01Icon);
export const AlertTriangle = defineIcon("AlertTriangle", Alert02Icon);
export const TriangleAlert = AlertTriangle;
export const BarChart3 = defineIcon("BarChart3", BarChartIcon);
export const CheckCircle2 = defineIcon("CheckCircle2", CheckmarkCircle02Icon);
export const CircleCheck = CheckCircle2;
export const Circle = defineIcon("Circle", CircleIcon);
export const Cloud = defineIcon("Cloud", CloudIcon);
export const Cpu = defineIcon("Cpu", CpuIcon);
export const Eraser = defineIcon("Eraser", EraserIcon);
export const Gauge = defineIcon("Gauge", DashboardSpeed01Icon);
export const GitBranch = defineIcon("GitBranch", GitBranchIcon);
export const GitPullRequest = defineIcon("GitPullRequest", GitPullRequestIcon);
export const MessagesSquare = defineIcon("MessagesSquare", BubbleChatIcon);
export const RotateCcw = defineIcon("RotateCcw", RotateCcwIcon);
export const Send = defineIcon("Send", SentIcon);
export const Trash2 = defineIcon("Trash2", Delete02Icon);
export const ArrowUp = defineIcon("ArrowUp", ArrowUp01Icon);
export const AtSign = defineIcon("AtSign", AtSignIcon);
export const CheckSquare = defineIcon("CheckSquare", CheckmarkSquare01Icon);
export const Folder = defineIcon("Folder", Folder01Icon);
export const Globe2 = defineIcon("Globe2", Globe02Icon);
export const Hash = defineIcon("Hash", HashIcon);
export const LayoutGrid = defineIcon("LayoutGrid", LayoutGridIcon);
export const List = defineIcon("List", LeftToRightListDashIcon);
export const ListEnd = defineIcon("ListEnd", ListEndIcon);
export const LoaderCircle = defineIcon("LoaderCircle", LoaderCircleIcon);
export const Mic = defineIcon("Mic", Mic01Icon);
export const Monitor = defineIcon("Monitor", MonitorIcon);
export const Network = defineIcon("Network", NetworkIcon);
export const PanelRight = defineIcon("PanelRight", PanelRightIcon);
export const Paperclip = defineIcon("Paperclip", PaperclipIcon);
export const Pin = defineIcon("Pin", LicensePinIcon);
export const Plug = defineIcon("Plug", PlugIcon);
export const Server = defineIcon("Server", ServerIcon);
export const ShieldCheck = defineIcon("ShieldCheck", ShieldCheckIcon);
export const Square = defineIcon("Square", Square01Icon);
export const Users = defineIcon("Users", UserMultiple02Icon);
export const Command = defineIcon("Command", CommandIcon);
export const GanttChart = defineIcon("GanttChart", SquareChartGanttIcon);
export const Kanban = defineIcon("Kanban", KanbanIcon);
export const Pencil = defineIcon("Pencil", PencilIcon);
export const SlidersHorizontal = defineIcon("SlidersHorizontal", SlidersHorizontalIcon);
export const UserCheck = defineIcon("UserCheck", UserCheck01Icon);

export function AnthropicIcon({ className = "size-3.5" }: { className?: string }): JSX.Element {
  return (
    <svg role="img" viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" />
    </svg>
  );
}
