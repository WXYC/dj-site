import AutoDJBanner from "@/src/components/experiences/modern/autoDJ/AutoDJBanner";
import FinishingBanner from "@/src/components/experiences/modern/flowsheet/FinishingBanner";
import FlowsheetSkeletonLoader from "@/src/components/experiences/modern/flowsheet/FlowsheetSkeletonLoader";
import GoLive from "@/src/components/experiences/modern/flowsheet/GoLive";
import InfiniteScroller from "@/src/components/experiences/modern/flowsheet/InfiniteScroller";
import OwnShowProvider from "@/src/components/experiences/modern/flowsheet/OwnShowProvider";
import SetTags from "@/src/components/experiences/modern/flowsheet/SetTags";
import SpecialtyQuestion from "@/src/components/experiences/modern/flowsheet/SpecialtyQuestion";
import PageHeader from "@/src/components/experiences/modern/Header/PageHeader";
import SSEConnectionIndicator from "@/src/components/shared/SSEConnectionIndicator";
import SSESubscription from "@/src/components/shared/SSESubscription";
import { Box } from "@mui/joy";
import { Suspense } from "react";

export type FlowsheetPageProps = {
  children: React.ReactNode;
  queue: React.ReactNode;
  entries: React.ReactNode;
};

export default function FlowsheetPage({
  children,
  queue,
  entries,
}: FlowsheetPageProps) {
  return (
    <OwnShowProvider>
      <SSESubscription surface="dashboard" />
      <AutoDJBanner />
      <PageHeader title="Flowsheet">
        <Box
          component="div"
          sx={{ display: "flex", alignItems: "center", gap: 1 }}
        >
          <SSEConnectionIndicator />
          <GoLive />
        </Box>
      </PageHeader>
      <SetTags />
      <SpecialtyQuestion />
      <FinishingBanner />
      <>
        {children}
        <InfiniteScroller>
          <Suspense fallback={<FlowsheetSkeletonLoader count={2} />}>
            {queue}
          </Suspense>
          <Suspense fallback={<FlowsheetSkeletonLoader count={8} />}>
            {entries}
          </Suspense>
        </InfiniteScroller>
      </>
    </OwnShowProvider>
  );
}
