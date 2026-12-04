// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/GuardedProbe.sol";

interface Vm {
    function prank(address) external;
    function expectRevert(bytes calldata) external;
}

contract GuardedProbeTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant ACCOUNT = address(0xA11CE);
    address constant ATTACKER = address(0xBAD);
    GuardedProbe probe;

    function setUp() public {
        probe = new GuardedProbe(ACCOUNT);
    }

    function testRecordAsAccount() public {
        bytes32 val = keccak256("hello");
        vm.prank(ACCOUNT);
        probe.record(val);
        require(probe.lastValue() == val, "lastValue mismatch");
    }

    function testRecordAsNonAccountReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GuardedProbe.NotGovernedAccount.selector, ATTACKER, ACCOUNT));
        vm.prank(ATTACKER);
        probe.record(keccak256("x"));
    }

    function testIntentionalRejectReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GuardedProbe.IntentionalProbeRevert.selector, bytes32(0)));
        vm.prank(ACCOUNT);
        probe.reject();
    }

    function testAdminActionAsAccount() public {
        vm.prank(ACCOUNT);
        probe.adminAction();
        require(probe.adminFlag(), "adminFlag not set");
    }

    function testAdminActionAsNonAccountReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GuardedProbe.NotGovernedAccount.selector, ATTACKER, ACCOUNT));
        vm.prank(ATTACKER);
        probe.adminAction();
    }
}
