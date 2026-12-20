import React from "react";
import NavBar from "./components/navBar";
import MusicBar from "@/components/musicBar";
import SheetMusicList from "./components/sheetMusicList";
import StatusBar from "@/components/base/statusBar";
import globalStyle from "@/constants/globalStyle";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native";
import { useSharedValue } from "react-native-reanimated";

export default function SheetDetail() {
    const scrollY = useSharedValue(0);

    return (
        <SafeAreaView
            edges={["bottom"]}
            style={[globalStyle.fwflex1, styles.pageBg]}>
            <StatusBar backgroundColor={"transparent"} />
            <NavBar />
            <SheetMusicList scrollYShared={scrollY} />
            <MusicBar />
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    pageBg: {
        backgroundColor: "#000000",
    },
    scrollScrim: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 90,
    },
});
