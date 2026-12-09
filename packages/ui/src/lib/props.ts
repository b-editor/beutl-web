import type * as React from "react";

// ui-sdk parts accept a class name, and children, as functions of their state.
// The wrappers merge their own classes into the caller's and place their own
// elements beside the children, so they take plain values.
export type StyledPartProps<P> = Omit<P, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
};

// For a part whose children are a render function of its own, like the toast
// region's.
export type StringClassName<P> = Omit<P, "className"> & { className?: string };
