// v49.300 / D473：平面画法总表。材质画法见 materials.ts，由 CastMedal 画。
import type { ReactNode } from "react";
import type { FlatId } from "./looks";
import { Code, Engrave, Halftone, Matisse } from "./modern";
import { Atlas, Line } from "./quiet";
import { CLASSIC, type ArtProps } from "./styles";

export const ARTS: Record<FlatId | "gilt", (p: ArtProps) => ReactNode> = { ...CLASSIC, line: Line, atlas: Atlas, code: Code, halftone: Halftone, engrave: Engrave, matisse: Matisse };
