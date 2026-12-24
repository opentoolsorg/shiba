import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  type ForwardRefExoticComponent,
  forwardRef,
  memo,
  type RefAttributes,
  type SVGProps,
} from "react";

type LucideProps = SVGProps<SVGSVGElement> & {
  /** px size of the square glyph; lucide default is 24. */
  size?: string | number;
  strokeWidth?: number;
  absoluteStrokeWidth?: boolean;
};
export type LucideIcon = ForwardRefExoticComponent<LucideProps & RefAttributes<SVGSVGElement>>;

export function defineIcon(name: string, icon: IconSvgElement): LucideIcon {
  // A page holds hundreds of icons, and their props almost never change.
  const Component = memo(forwardRef<SVGSVGElement, LucideProps>(({ size = 24, ...props }, ref) => (
    <HugeiconsIcon ref={ref} icon={icon} size={size} {...props} />
  )));
  Component.displayName = name;
  return Component;
}
